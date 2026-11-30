import asyncio
import json
import sqlite3
import time

import httpx
import pytest

from app.accounts import AccountStore, USER_COOKIE, USER_SESSION_SECONDS, derive_password
from app.main import create_app
from app.protocol import COMMAND, STATE
from app.store import Store

from test_service import Clock, IMEI, TOKEN, Vendor, ZONE, config, once


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_shared_code_sessions_and_device_isolation(tmp_path):
    first_imei = "111111111111111"
    second_imei = "222222222222222"
    clock = Clock()
    states = {imei: {**Vendor(clock).state, "imei": imei, "tempSet": temp}
              for imei, temp in [(IMEI, 26), (first_imei, 24), (second_imei, 28)]}
    commands = []

    def upstream(request):
        assert "Cookie" not in request.headers and "Authorization" not in request.headers
        if request.url.path == STATE:
            imei = request.url.params["imei"]
            return httpx.Response(200, headers={"Set-Cookie": "ignored=yes; Path=/"},
                                  json={"success": True, "result": {**states[imei], "timestamp": int(clock())}})
        assert request.url.path == COMMAND
        data = json.loads(request.content)
        imei = data.pop("imei")
        commands.append(imei)
        states[imei].update(data)
        return httpx.Response(200, json={"success": True})

    app = create_app(config(tmp_path), transport=httpx.MockTransport(upstream), background=False, clock=clock)
    request_header = {"X-AC-Request": "1"}
    password = "synthetic passphrase for unit testing"

    def browser():
        return httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="https://testserver.local")

    async with app.router.lifespan_context(app), browser() as first, browser() as second, browser() as admin:
        accounts = app.state.accounts
        invite, deadline = accounts.issue_code(clock())
        assert accounts.issue_code(clock()) is None
        activation = {"imei": first_imei, "password": password, "invite": invite}
        assert (await first.post("/api/user-login", json=activation)).status_code == 403
        assert (await first.post("/api/user-login", json={**activation, "imei": IMEI}, headers=request_header)).status_code == 401
        assert (await first.post("/api/user-login", json={**activation, "password": "1234567", "enroll": True}, headers=request_header)).status_code == 401
        activated = await first.post("/api/user-login", json={**activation, "enroll": True}, headers=request_header)
        assert activated.status_code == 204
        cookie = next(header for header in activated.headers.get_list("set-cookie") if header.startswith(f"{USER_COOKIE}="))
        assert all(flag in cookie for flag in ("HttpOnly", "Secure", "SameSite=strict", f"Max-Age={USER_SESSION_SECONDS}"))
        clock.now += 4 * 86400
        second_activation = {**activation, "imei": second_imei, "password": "12345678"}
        activated = await second.post("/api/user-login", json={**second_activation, "enroll": True}, headers=request_header)
        assert activated.status_code == 204
        assert f"Max-Age={26 * 86400}" in activated.headers["set-cookie"]
        assert (await admin.post("/api/login", json={"token": TOKEN}, headers=request_header)).status_code == 204

        first_status = (await first.get("/api/status")).json()
        second_status = (await second.get("/api/status")).json()
        assert first_status["entitlement_expires_at"] == second_status["entitlement_expires_at"] == deadline
        first_id, second_id = first_status["context"], second_status["context"]
        assert first_id != second_id
        first_header = {**request_header, "X-AC-Context": first_id}
        second_header = {**request_header, "X-AC-Context": second_id}
        assert (await first.post("/api/control", json={"power": True}, headers=request_header)).status_code == 403
        assert (await second.post("/api/control", json={"power": True}, headers=first_header)).status_code == 409
        assert (await second.get("/api/history", headers=first_header)).status_code == 409
        assert (await admin.post("/api/control", json={"power": True}, headers=first_header)).status_code == 409
        assert not commands

        assert (await first.post("/api/control", json={"power": True, "temperature": 23}, headers=first_header)).status_code == 200
        assert commands and set(commands) == {first_imei}
        assert (await first.get("/api/history")).json()[0]["state"]["temperature"] == 23
        assert (await second.get("/api/history")).json() == []
        assert (await second.post("/api/refresh", headers=second_header)).json()["state"]["temperature"] == 28
        assert (await admin.get("/api/history")).json() == []
        assert (await first.post("/api/temperature-rules", json={"name": "own rule", "comparison": "gte", "threshold": 28,
                       "action": {"power": True}}, headers=first_header)).status_code == 201
        assert (await second.get("/api/temperature-rules")).json() == []

        assert (await first.post("/api/user-login", json={**activation, "password": password + " wrong"},
                                 headers=request_header)).status_code == 401
        duplicate = await first.post("/api/user-login", json={**activation, "password": password + " wrong",
                                     "enroll": True}, headers=request_header)
        assert duplicate.status_code == 401
        session = first.cookies.get(USER_COOKIE)
        assert (await first.post("/api/logout", headers=first_header)).status_code == 204
        assert accounts.authenticate(session, clock()) is None
        clock.now = deadline - 1
        assert (await second.get("/api/status")).status_code == 200
        assert (await first.post("/api/user-login", json={"imei": first_imei, "password": password},
                                 headers=request_header)).status_code == 204
        clock.now = deadline
        assert (await second.get("/api/status")).status_code == 401
        assert (await first.get("/api/status")).status_code == 401
        assert (await first.post("/api/user-login", json=activation, headers=request_header)).status_code == 401
        assert (await first.post("/api/user-login", json={**activation, "enroll": True}, headers=request_header)).status_code == 401
        assert accounts.issue_code(clock()) is None
        assert (await admin.get("/api/status", headers={"Authorization": f"Bearer {TOKEN}"})).status_code == 200


@pytest.mark.anyio
async def test_legacy_user_requires_shared_code_and_does_not_replay_old_schedule(tmp_path):
    settings = config(tmp_path)
    clock = Clock()
    imei, user_id = "111111111111111", "mock-legacy-owner"
    password, salt = "synthetic original passphrase", b"mock salt"
    accounts = AccountStore(settings.database)
    with accounts.db:
        accounts.db.execute("INSERT INTO users VALUES (?, ?, ?, ?)",
                            (user_id, imei, salt, derive_password(password, salt)))
    store = Store(accounts.directory / f"{user_id}.sqlite3", imei, ZONE)
    store.save_schedule(once(clock, seconds=5), clock())
    store.close()
    accounts.close()
    clock.now += 10

    app = create_app(settings, background=False, clock=clock)
    headers = {"X-AC-Request": "1"}
    async with app.router.lifespan_context(app), httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="https://testserver.local"
    ) as client:
        assert app.state.user_services == {}
        details = {"imei": imei, "password": password}
        assert (await client.post("/api/user-login", json=details, headers=headers)).status_code == 401
        code, deadline = app.state.accounts.issue_code(clock())
        assert (await client.post("/api/user-login", json={**details, "invite": code}, headers=headers)).status_code == 204
        assert (await client.get("/api/status")).json()["entitlement_expires_at"] == deadline
        schedule = (await client.get("/api/schedules")).json()[0]
        assert not schedule["enabled"] and schedule["next_at"] is None
        assert (await client.get("/api/runs")).json() == []


@pytest.mark.anyio
async def test_deadline_stops_background_and_releases_runtime(tmp_path):
    settings = config(tmp_path)
    imei = "111111111111111"
    start = time.monotonic()

    def clock():
        return 1796025000 + time.monotonic() - start

    accounts = AccountStore(settings.database)
    _, deadline = accounts.issue_code(clock() - USER_SESSION_SECONDS + 0.85)
    receipt = accounts.request_enrollment(imei, b"salt", b"digest", deadline, clock())
    assert accounts.approve(imei, receipt, clock())
    user_id = accounts.user(imei)["id"]
    accounts.close()
    upstream_calls = []

    def upstream(request):
        assert request.url.path == STATE
        target = request.url.params["imei"]
        upstream_calls.append((target, clock()))
        return httpx.Response(200, json={"success": True,
            "result": {**Vendor(clock).state, "imei": target, "timestamp": int(clock())}})

    transport = httpx.MockTransport(upstream)
    app = create_app(settings, transport=transport, clock=clock)
    async with app.router.lifespan_context(app):
        runtime = app.state.user_services[user_id]
        await runtime.service.poll()
        assert any(target == imei for target, _ in upstream_calls)
        async with asyncio.timeout(5):
            while not runtime.service.device.client.is_closed:
                await asyncio.sleep(0.02)
        assert user_id not in app.state.user_services
        with pytest.raises(sqlite3.ProgrammingError, match="closed database"):
            runtime.service.store.schedules()
        before = list(upstream_calls)
        await runtime.service.poll()
        await runtime.service.tick()
        assert [call for call in upstream_calls if call[0] == imei] == [call for call in before if call[0] == imei]
        assert all(when < deadline for target, when in upstream_calls if target == imei)
        await app.state.service.poll()
        assert upstream_calls[-1][0] == IMEI

    restarted = create_app(settings, transport=transport, clock=clock, background=False)
    async with restarted.router.lifespan_context(restarted):
        assert restarted.state.user_services == {}
        assert restarted.state.accounts.issue_code(clock()) is None
