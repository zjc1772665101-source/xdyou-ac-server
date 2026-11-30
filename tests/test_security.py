import asyncio

import httpx
import pytest

from app.main import create_app
from test_service import Clock, TOKEN, Vendor, config

ADMIN = {"Authorization": f"Bearer {TOKEN}"}
BROWSER = {"X-AC-Request": "1"}


@pytest.fixture
def anyio_backend():
    return "asyncio"


def make_app(tmp_path, clock, **settings):
    return create_app(config(tmp_path, **settings), background=False, clock=clock, sleep=clock.sleep,
                      transport=httpx.MockTransport(Vendor(clock)))


def browser(app, peer="198.51.100.10", host="air.example.com"):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app, client=(peer, 40000)), base_url=f"https://{host}")


@pytest.mark.anyio
async def test_only_loopback_can_forward_a_single_valid_cf_ip(tmp_path):
    app = make_app(tmp_path, Clock(), trust_cf_header=True)
    async with app.router.lifespan_context(app), browser(app) as direct, browser(app, "127.0.0.1") as tunnel, browser(app, "::1") as tunnel6:
        spoof = {**ADMIN, "CF-Connecting-IP": "203.0.113.8", "X-Forwarded-For": "203.0.113.9"}
        assert (await direct.get("/api/admin/security", headers=spoof)).json()["current_ip"] == "198.51.100.10"
        for client in (tunnel, tunnel6):
            assert (await client.get("/api/admin/security", headers=spoof)).json()["current_ip"] == "203.0.113.8"
            assert (await client.get("/api/admin/security", headers={**ADMIN, "CF-Connecting-IP": "2001:0DB8::1"})).json()["current_ip"] == "2001:db8::1"
            for invalid in (None, "198.51.100.1, 198.51.100.2", "198.51.100.1:5432", "fe80::1%eth0", "::ffff:127.0.0.1"):
                headers = ADMIN if invalid is None else {**ADMIN, "CF-Connecting-IP": invalid}
                assert (await client.get("/api/admin/security", headers=headers)).status_code == 400
            assert (await client.get("/healthz")).status_code == 204
        duplicate = [*ADMIN.items(), ("CF-Connecting-IP", "203.0.113.8"), ("CF-Connecting-IP", "203.0.113.8")]
        assert (await tunnel.get("/api/admin/security", headers=duplicate)).status_code == 400
        assert (await direct.get("/healthz")).status_code == 404
        assert (await tunnel.get("/healthz", headers=spoof)).status_code == 404


@pytest.mark.anyio
async def test_auth_failures_expire_escalate_and_persist(tmp_path):
    clock = Clock()
    app = make_app(tmp_path, clock)
    attacker = "198.51.100.15"
    async with app.router.lifespan_context(app), browser(app, attacker) as client:
        for _ in range(4):
            assert (await client.post("/api/login", json={"token": "wrong"}, headers=BROWSER)).status_code == 401
            result = await client.post("/api/user-login", json={"imei": "not-an-imei", "invite": "bad"}, headers=BROWSER)
            assert result.status_code == 401 and result.json() == {"detail": "身份验证失败"}
        assert (await client.get("/")).status_code == 403
        async with browser(app) as admin:
            overview = (await admin.get("/api/admin/security", headers=ADMIN)).json()
            assert overview["bans"][0]["expires_at"] == clock() + 1800
            assert overview["bans"][0]["hit_count"] == 1
    app = make_app(tmp_path, clock)
    async with app.router.lifespan_context(app), browser(app, attacker) as client, browser(app) as admin:
        assert (await client.get("/", headers={"CF-Connecting-IP": "198.51.100.16"})).status_code == 403
        clock.now += 1800
        assert (await client.get("/")).status_code == 200
        for _ in range(8):
            assert (await client.post("/api/login", json={"token": "wrong"}, headers=BROWSER)).status_code == 401
        assert (await client.get("/")).status_code == 403
        result = (await admin.get("/api/admin/security", headers=ADMIN)).json()
        assert result["bans"][0]["expires_at"] == clock() + 86400
        assert result["bans"][0]["hit_count"] == 3
        assert {event["kind"] for event in result["events"]} >= {"auth_failure", "blocked", "auto_ban"}


@pytest.mark.anyio
async def test_admin_only_manual_bans_cidr_expiry_and_removal(tmp_path):
    clock = Clock()
    app = make_app(tmp_path, clock)
    async with app.router.lifespan_context(app), browser(app) as admin, browser(app, "2001:db8:1::5") as client:
        for target in ("198.51.100.10", "198.51.100.0/24", "127.0.0.0/8", "127.1.2.3", "::1", "::ffff:127.0.0.1", "::/0", "garbage"):
            assert (await admin.post("/api/admin/bans", json={"target": target, "reason": "test"}, headers=ADMIN)).status_code == 422
        ban = await admin.post("/api/admin/bans", json={"target": "2001:0DB8:1::f/48", "reason": "test", "minutes": 1}, headers=ADMIN)
        assert ban.status_code == 201 and ban.json()["target"] == "2001:db8:1::/48"
        assert (await client.get("/assets/style.css")).status_code == 403
        clock.now += 60
        assert (await client.get("/")).status_code == 200
        ban = await admin.post("/api/admin/bans", json={"target": "2001:db8:1::5/128", "reason": "test"}, headers=ADMIN)
        assert ban.json()["expires_at"] is None and ban.json()["target"] == "2001:db8:1::5"
        assert (await client.get("/")).status_code == 403
        assert (await admin.delete(f"/api/admin/bans/{ban.json()['id']}", headers=ADMIN)).status_code == 204
        assert (await client.get("/")).status_code == 200
        assert (await client.get("/api/admin/security")).status_code == 403
        imei = "123456789012345"
        invite, _ = app.state.accounts.issue_code(clock())
        data = {"imei": imei, "invite": invite, "password": "a fake valid passphrase"}
        assert (await client.post("/api/user-login", json={**data, "enroll": True}, headers=BROWSER)).status_code == 204
        assert (await client.get("/api/admin/security")).status_code == 403
        assert (await client.post("/api/admin/bans", json={"target": "198.51.100.2", "reason": "test"}, headers=BROWSER)).status_code == 403
        assert (await client.delete("/api/admin/bans/1", headers=BROWSER)).status_code == 403
        # 同一 IP 累计最多自助开通 5 台设备（不随时间重置，且换 IP 不受影响）
        for offset in range(1, 5):
            assert (await client.post("/api/user-login", json={**data, "imei": f"12345678901234{5 + offset}", "enroll": True}, headers=BROWSER)).status_code == 204
        sixth = await client.post("/api/user-login", json={**data, "imei": "123456789012350", "enroll": True}, headers=BROWSER)
        assert sixth.status_code == 429 and int(sixth.headers["Retry-After"]) > 0
        clock.now += 86400
        assert (await client.post("/api/user-login", json={**data, "imei": "123456789012350", "enroll": True}, headers=BROWSER)).status_code == 429
        async with browser(app, "2001:db8:1::6") as other_ip:
            assert (await other_ip.post("/api/user-login", json={**data, "imei": "123456789012350", "enroll": True}, headers=BROWSER)).status_code == 204


@pytest.mark.anyio
async def test_write_limits_by_ip_and_device_and_body_limit(tmp_path):
    app = make_app(tmp_path, Clock())
    async with app.router.lifespan_context(app), browser(app) as client, browser(app, "198.51.100.18") as second:
        for path, action in [("refresh", None), ("control", {"power": True})]:
            for _ in range(5):
                assert (await client.post(f"/api/{path}", json=action, headers=ADMIN)).status_code == 200
            for other in (client, second):
                result = await other.post(f"/api/{path}", json=action, headers=ADMIN)
                assert result.status_code == 429 and int(result.headers["Retry-After"]) > 0
        result = await client.post("/api/schedules", content=b"x" * 65537, headers=ADMIN)
        assert result.status_code == 413 and "default-src 'none'" in result.headers["Content-Security-Policy"]

        async def chunks():
            yield b"x" * 32768
            yield b"x" * 32768
            yield b"x"

        assert (await client.post("/api/schedules", content=chunks(), headers=ADMIN)).status_code == 413


@pytest.mark.anyio
async def test_probe_and_flood_auto_bans_and_local_health_survives(tmp_path):
    app = make_app(tmp_path, Clock())
    async with app.router.lifespan_context(app), browser(app) as scan, browser(app, "198.51.100.17") as flood, browser(app, "127.0.0.1") as local:
        for i in range(40):
            assert (await scan.get(f"/probe/{i}")).status_code == 404
        assert (await scan.get("/")).status_code == 403
        for _ in range(5):
            assert (await flood.post("/api/refresh", headers=ADMIN)).status_code == 200
        for _ in range(30):
            assert (await flood.post("/api/refresh", headers=ADMIN)).status_code == 429
        assert (await flood.get("/")).status_code == 403
        for i in range(40):
            assert (await local.get(f"/probe/{i}")).status_code == 404
        assert (await local.get("/healthz")).status_code == 204


@pytest.mark.anyio
async def test_concurrency_limit_while_reading_request_bodies(tmp_path):
    app = make_app(tmp_path, Clock(), max_inflight=4)
    release = asyncio.Event()
    entries = asyncio.Queue()

    async def slow_body():
        await entries.put(True)
        await release.wait()
        yield b"{}"

    async with app.router.lifespan_context(app), browser(app) as client, browser(app, "127.0.0.1") as local:
        pending = [asyncio.create_task(client.post("/api/schedules", content=slow_body(), headers=ADMIN)) for _ in range(4)]
        try:
            for _ in pending:
                await asyncio.wait_for(entries.get(), timeout=5)
            assert (await client.get("/")).status_code == 503
            assert (await local.get("/healthz")).status_code == 204
        finally:
            release.set()
            await asyncio.gather(*pending)
        assert (await client.get("/")).status_code == 200


@pytest.mark.anyio
async def test_host_only_sessions_and_security_headers_on_both_domains(tmp_path):
    app = make_app(tmp_path, Clock())
    async with app.router.lifespan_context(app), browser(app) as client:
        chinese = "https://空调.example.com"
        urls = (chinese, "https://air.example.com")
        logged_in = await client.post(chinese + "/api/login", json={"token": TOKEN}, headers=BROWSER)
        admin_cookie = next(cookie for cookie in logged_in.headers.get_list("set-cookie") if cookie.startswith("xdyou_ac_session="))
        assert "domain=" not in admin_cookie.lower()
        assert all(flag in admin_cookie for flag in ("Secure", "HttpOnly", "SameSite=strict"))
        assert (await client.get(urls[0] + "/api/admin/security")).status_code == 200
        assert (await client.get(urls[1] + "/api/admin/security")).status_code == 403
        for url in urls:
            response = await client.get(url + "/")
            assert response.status_code == 200
            assert "script-src 'self'" in response.headers["Content-Security-Policy"]
            assert '<title>西电云空调</title>' in response.text
