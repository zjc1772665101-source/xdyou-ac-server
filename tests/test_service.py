import asyncio
import json
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.config import Settings
from app.automation import AutomationSettings, TemperatureRule
from app.main import COOKIE, create_app
from app.models import Action, Schedule
from app.protocol import COMMAND, HEADERS, STATE, DeviceClient, DeviceError, requested_commands
from app.service import AirconService
from app.store import Store


IMEI = "000000000000000"
TOKEN = "mock-only-token-00000000000000000"
ZONE = ZoneInfo("Asia/Shanghai")


class Clock:
    def __init__(self, now=1796025000):
        self.now = now

    def __call__(self):
        return self.now

    async def sleep(self, seconds):
        self.now += seconds


class Vendor:
    def __init__(self, clock):
        self.clock = clock
        self.offline = False
        self.stale = False
        self.accept_without_applying = False
        self.commands = []
        self.state = {
            "imei": IMEI, "switchStatus": 0, "runMode": 2, "tempSet": 26,
            "indoorTemp": 23.5, "windSpeed": 0, "verticalSwing": 0, "strongMode": 0,
            "electricHeating": 0, "electricAmount": 10.25, "errCode": None,
        }

    def __call__(self, request):
        assert request.url.scheme == "https" and request.url.host == "gxkt.juhaolian.cn"
        assert request.headers["Content-Type"] == HEADERS["Content-Type"]
        assert request.headers["User-Agent"] == HEADERS["User-Agent"]
        assert "Authorization" not in request.headers and "Cookie" not in request.headers
        if self.offline:
            raise httpx.ConnectError("mock has no power", request=request)
        if request.method == "GET":
            assert request.url.path == STATE and dict(request.url.params) == {"imei": IMEI}
            timestamp = int(self.clock() - (3600 if self.stale else 0))
            return httpx.Response(200, headers={"Set-Cookie": "ignored=value; Path=/"}, json={
                "success": True, "code": 200, "result": {"timestamp": timestamp, **self.state},
            })
        assert request.method == "POST" and request.url.path == COMMAND and not request.url.query
        data = json.loads(request.content)
        assert data.pop("imei") == IMEI
        self.commands.append(data)
        if not self.accept_without_applying:
            for key, value in data.items():
                if key in self.state:
                    self.state[key] = int(value)
        return httpx.Response(200, json={"success": True, "result": None})


def config(tmp_path, **kwargs):
    return Settings(IMEI, TOKEN, tmp_path / "data.sqlite3", **kwargs)


def once(clock, seconds=60, **changes):
    values = dict(name="早晨开机", kind="once", at=datetime.fromtimestamp(clock() + seconds, ZONE),
                  action={"power": True}, retry_window=60, retry_interval=5)
    return Schedule(**{**values, **changes})


def test_protocol_combination_and_null_temperature(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    store = Store(tmp_path / "db.sqlite3", IMEI, ZONE)

    async def exercise():
        async with httpx.AsyncClient(transport=httpx.MockTransport(vendor)) as http:
            service = AirconService(DeviceClient(http, IMEI, clock), store, 300, clock=clock, sleep=clock.sleep)
            first = await service.refresh()
            assert first["state"]["indoor_temperature"] == 23.5
            assert first["state"]["electric_amount"] == 10.25
            result = await service.control(Action(power=True, mode="heat", temperature=24, speed="low", swing=True, heating=True))
            assert result["freshness"] == "recent" and result["state"]["power"] is True
            assert result["state"]["speed"] == "low" and result["state"]["temperature"] == 24
            before = len(vendor.commands)
            await service.control(Action(power=True, mode="heat", temperature=24, speed="low", swing=True, heating=True))
            assert len(vendor.commands) == before
            await service.control(Action(strong=True))
            await service.control(Action(power=False))
            vendor.state["indoorTemp"] = None
            result = await service.refresh()
            assert result["state"]["indoor_temperature"] is None and result["state"]["power"] is False
            assert "imei" not in result["state"]

    try:
        asyncio.run(exercise())
        assert vendor.commands == [
            {"switchStatus": 1},
            {"runMode": "1", "indoorClean": 0, "outdoorClean": 0, "strongMode": 0,
             "electricHeating": 0, "tempView": 23, "tempSet": 23, "windSpeed": 0},
            {"tempSet": 24}, {"windSpeed": "2", "strongMode": 0}, {"verticalSwing": 1},
            {"electricHeating": 1}, {"strongMode": 1, "windSpeed": 0},
            {"switchStatus": 0, "indoorClean": 0, "outdoorClean": 0, "electricHeating": 0},
        ]
    finally:
        store.close()


@pytest.mark.parametrize(("mode", "wire", "temperature", "speed"), [
    ("fan", "0", 25, 3), ("heat", "1", 23, 0), ("cool", "2", 26, 0),
    ("dry", "3", 25, 0), ("auto", "4", 25, 0),
])
def test_mode_resets(mode, wire, temperature, speed):
    [(field, command)] = list(requested_commands(Action(mode=mode)))
    assert field == "mode" and command.payload["runMode"] == wire
    assert command.payload["tempView"] == command.payload["tempSet"] == temperature
    assert command.payload["windSpeed"] == speed


@pytest.mark.parametrize(("response", "reason"), [
    (httpx.Response(401), "HTTP 401"),
    (httpx.Response(302, headers={"Location": "https://example.com/"}), "HTTP 302"),
    (httpx.Response(200, json={"success": False, "message": "错误 " + IMEI}), "错误 [已隐藏]"),
    (httpx.Response(200, text="<html>"), "未返回有效 JSON"),
    (httpx.Response(200, json={"success": True, "result": {"imei": "different"}}), "编号与配置不符"),
])
def test_vendor_errors_are_sanitized_and_do_not_start_login(response, reason):
    requests = []

    def handle(request):
        requests.append(request)
        return response

    async def exercise():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            with pytest.raises(DeviceError, match=reason.replace("[", r"\[").replace("]", r"\]")):
                await DeviceClient(client, IMEI).state()

    asyncio.run(exercise())
    assert len(requests) == 1 and requests[0].url.path == STATE


def test_offline_retries_and_post_command_confirmation(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    store = Store(tmp_path / "db.sqlite3", IMEI, ZONE)
    store.save_schedule(once(clock), clock())

    async def exercise():
        async with httpx.AsyncClient(transport=httpx.MockTransport(vendor)) as http:
            service = AirconService(DeviceClient(http, IMEI, clock), store, 300, clock=clock, sleep=clock.sleep)
            await service.tick()
            assert store.runs(1) == []
            clock.now += 60
            vendor.offline = True
            await service.tick()
            assert not vendor.commands and store.runs(1)[0]["status"] == "pending"
            await service.tick()
            assert len(store.runs(1)[0]["attempts"]) == 1

            clock.now += 5
            vendor.offline = False
            vendor.stale = True
            vendor.accept_without_applying = True
            await service.tick()
            assert "过期" in store.runs(1)[0]["reason"]

            clock.now += 5
            vendor.stale = False
            await service.tick()
            assert "不一致" in store.runs(1)[0]["reason"]

            clock.now += 5
            vendor.accept_without_applying = False
            await service.tick()
            [run] = store.runs(1)
            assert run["status"] == "success" and service.status()["state"]["power"]
            assert [attempt["status"] for attempt in run["attempts"]] == ["failed", "failed", "failed", "success"]
            assert vendor.commands == [{"switchStatus": 1}] * 3
            assert store.schedules()[0]["next_at"] is None

    try:
        asyncio.run(exercise())
    finally:
        store.close()


def test_restart_recovery_and_missed_window(tmp_path):
    clock = Clock()
    path = tmp_path / "db.sqlite3"
    store = Store(path, IMEI, ZONE)
    store.save_schedule(once(clock, 1, retry_window=15), clock())
    store.save_schedule(once(clock, 1, retry_window=60), clock())
    clock.now += 20
    store.enqueue_due(clock())
    store.start_attempt(clock())
    store.close()

    reopened = Store(path, IMEI, ZONE)
    try:
        reopened.recover(clock())
        failed, recoverable = sorted(reopened.runs(5), key=lambda run: run["id"])
        assert failed["status"] == "failed" and not failed["attempts"]
        assert recoverable["status"] == "pending" and recoverable["attempts"][0]["status"] == "interrupted"
        run = reopened.start_attempt(clock())
        reopened.finish_attempt(run, clock())
        assert reopened.runs(5)[0]["status"] == "success"
    finally:
        reopened.close()
    with pytest.raises(ValueError, match="已绑定"):
        Store(path, IMEI, ZoneInfo("UTC"))


def test_daily_weekly_and_recovery_across_days(tmp_path):
    monday = datetime(2026, 11, 30, 6, 0, tzinfo=ZONE)
    daily = Schedule(name="每日", kind="daily", clock="07:00", action={"power": True})
    weekly = Schedule(name="周一和周三", kind="weekly", clock="07:00", weekdays=[0, 2], action={"power": False})
    assert datetime.fromtimestamp(daily.next_after(monday.timestamp(), ZONE), ZONE).hour == 7
    assert datetime.fromtimestamp(weekly.next_after((monday + timedelta(hours=2)).timestamp(), ZONE), ZONE).weekday() == 2
    store = Store(tmp_path / "db.sqlite3", IMEI, ZONE)
    try:
        store.save_schedule(daily, monday.timestamp())
        now = (monday + timedelta(days=2, hours=1, minutes=3)).timestamp()
        store.enqueue_due(now)
        store.enqueue_due(now)
        current = store.start_attempt(now)
        assert current is not None and now - current["scheduled_at"] == 180
        assert {run["status"] for run in store.runs(5)} == {"failed", "running"}
    finally:
        store.close()


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_api_auth_cookie_expiry_and_crud(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    app = create_app(config(tmp_path), transport=httpx.MockTransport(vendor), background=False, clock=clock)
    browser = {"X-AC-Request": "1"}
    bearer = {"Authorization": f"Bearer {TOKEN}"}
    async with app.router.lifespan_context(app), httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="https://testserver.local",
    ) as client:
        home = await client.get("/")
        assert home.status_code == 200
        assert "frame-ancestors 'none'" in home.headers["Content-Security-Policy"]
        for path in ("status", "history", "runs", "schedules"):
            assert (await client.get(f"/api/{path}")).status_code == 401
        assert (await client.post("/api/control", json={"power": True})).status_code == 401
        assert (await client.post("/api/login", json={"token": TOKEN})).status_code == 403
        assert (await client.post("/api/login", json={"token": "wrong"}, headers=browser)).status_code == 401
        result = await client.post("/api/login", json={"token": TOKEN}, headers=browser)
        assert result.status_code == 204
        assert all(flag in result.headers["Set-Cookie"] for flag in ("HttpOnly", "Secure", "SameSite=strict"))
        signed_cookie = client.cookies.get(COOKIE)
        assert (await client.post("/api/control", json={"power": True})).status_code == 403
        assert not vendor.commands
        result = await client.post("/api/refresh", headers=browser)
        assert result.json()["state"]["indoor_temperature"] == 23.5
        assert (await client.post("/api/control", json={"power": True}, headers=bearer)).status_code == 200
        spec = once(clock).model_dump(mode="json")
        created = await client.post("/api/schedules", json=spec, headers=browser)
        assert created.status_code == 201
        edit_path = f"/api/schedules/{created.json()['id']}"
        saved = await client.put(edit_path, json={**spec, "name": "修改"}, headers=browser)
        assert saved.json()["name"] == "修改"
        assert (await client.delete(edit_path, headers=browser)).status_code == 204
        assert (await client.get("/api/schedules")).json() == []
        result = await client.post("/api/control", json={"power": False, "temperature": 26}, headers=browser)
        assert result.status_code == 422
        assert (await client.post("/api/logout", headers=browser)).status_code == 204
        assert (await client.get("/api/status")).status_code == 401
        client.cookies.set(COOKIE, signed_cookie + "x", domain="testserver.local")
        assert (await client.get("/api/status")).status_code == 401
        assert (await client.post("/api/login", json={"token": TOKEN}, headers=browser)).status_code == 204
        clock.now += 28801
        assert (await client.get("/api/status")).status_code == 401
        assert (await client.get("/api/status", headers=bearer)).status_code == 200
        assert (await client.post("/api/login", json={"token": TOKEN}, headers=browser)).status_code == 204
        assert (await client.get("/api/status")).status_code == 200


@pytest.mark.anyio
async def test_apscheduler_lifespan_dispatches_once(tmp_path):
    vendor = Vendor(time.time)
    app = create_app(config(tmp_path, poll_seconds=10), transport=httpx.MockTransport(vendor))
    headers = {"Authorization": f"Bearer {TOKEN}"}
    async with app.router.lifespan_context(app), httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="http://testserver.local",
    ) as client:
        spec = once(time.time, 0.35).model_dump(mode="json")
        assert (await client.post("/api/schedules", json=spec, headers=headers)).status_code == 201
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            runs = (await client.get("/api/runs", headers=headers)).json()
            if runs and runs[0]["status"] == "success":
                break
            await asyncio.sleep(0.05)
        assert len(runs) == 1 and runs[0]["status"] == "success"
        assert vendor.commands == [{"switchStatus": 1}]


@pytest.mark.anyio
async def test_retry_window_exhaustion_and_cancellation(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    vendor.offline = True
    app = create_app(config(tmp_path), transport=httpx.MockTransport(vendor), background=False, clock=clock)
    async with app.router.lifespan_context(app):
        service = app.state.service
        store = service.store
        first = store.save_schedule(once(clock, 1, retry_window=15), clock())
        second = store.save_schedule(once(clock, 1), clock())
        clock.now += 1
        await service.tick()
        await service.tick()
        assert all(run["status"] == "pending" for run in store.runs(2))
        assert store.delete_schedule(second["id"])
        for _ in range(3):
            clock.now += 5
            await service.tick()
        by_schedule = {run["schedule_id"]: run for run in store.runs(2)}
        failed = by_schedule[first["id"]]
        assert failed["status"] == "failed" and len(failed["attempts"]) == 3
        assert "重试窗口" in failed["reason"] and "无法连接" in failed["reason"]
        cancelled = by_schedule[second["id"]]
        assert cancelled["status"] == "cancelled" and len(cancelled["attempts"]) == 1
        assert not vendor.commands


def rule(**overrides):
    values = {"name": "高温制冷", "comparison": "gte", "threshold": 28.5, "action": {"power": True}}
    return TemperatureRule(**{**values, **overrides})


@asynccontextmanager
async def with_automation(tmp_path, clock, vendor):
    app = create_app(config(tmp_path), transport=httpx.MockTransport(vendor), background=False,
                     clock=clock, sleep=clock.sleep)
    async with app.router.lifespan_context(app):
        yield app.state.service


@pytest.mark.anyio
@pytest.mark.parametrize(("comparison", "threshold", "power"), [("gte", 28.5, True), ("lte", 16.0, False)])
async def test_temperature_requires_fresh_distinct_consecutive_polls(tmp_path, comparison, threshold, power):
    clock = Clock()
    vendor = Vendor(clock)
    vendor.state["switchStatus"] = int(not power)
    vendor.state["indoorTemp"] = threshold
    async with with_automation(tmp_path, clock, vendor) as service:
        service.store.save_rule(rule(comparison=comparison, threshold=threshold, action={"power": power}))
        await service.refresh()
        assert service.store.rules()[0]["samples"] == 0
        await service.poll()
        await service.poll()
        assert service.store.rules()[0]["samples"] == 1
        assert not vendor.commands
        clock.now += 10
        vendor.stale = True
        await service.poll()
        assert service.store.rules()[0]["samples"] == 0
        clock.now += 10
        vendor.stale = False
        await service.poll()
        assert service.store.rules()[0]["samples"] == 1
        clock.now += 10
        vendor.state["indoorTemp"] = None
        await service.poll()
        assert service.store.rules()[0]["samples"] == 0
        clock.now += 10
        vendor.state["indoorTemp"] = threshold
        await service.poll()
        assert not vendor.commands
        clock.now += 10
        await service.poll()
        assert vendor.commands[0]["switchStatus"] == int(power)
        [run] = service.store.activity(5)
        assert (run["source"], run["status"], run["details"]["temperature"], run["details"]["threshold"]) == (
            "temperature", "success", threshold, threshold,
        )
        assert run["details"]["comparison"] == comparison and run["ended_at"]


@pytest.mark.anyio
async def test_hysteresis_or_cooldown_rearms_and_redundancy_is_skipped(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    vendor.state["indoorTemp"] = 28.5
    async with with_automation(tmp_path, clock, vendor) as service:
        service.store.save_rule(rule(consecutive_samples=1, cooldown_minutes=2))
        await service.poll()
        vendor.state["switchStatus"] = 0
        for value in (28.0, 28.6):
            clock.now += 10
            vendor.state["indoorTemp"] = value
            await service.poll()
        assert len(vendor.commands) == 1
        for value in (27.5, 28.5):
            clock.now += 10
            vendor.state["indoorTemp"] = value
            await service.poll()
        assert len(vendor.commands) == 2
        vendor.state["switchStatus"] = 0
        clock.now += 119
        await service.poll()
        assert len(vendor.commands) == 2
        clock.now += 1
        await service.poll()
        assert len(vendor.commands) == 3
        clock.now += 120
        await service.poll()
        assert len(vendor.commands) == 3 and service.store.activity(10)[0]["status"] == "skipped"


def test_cross_midnight_uses_start_weekday_and_end_is_exclusive():
    spec = rule(weekdays=[0], starts_at="23:00", ends_at="07:30")
    monday = datetime(2026, 11, 30, tzinfo=ZONE)
    assert not spec.is_active(monday.replace(hour=7))
    assert not spec.is_active(monday.replace(hour=22, minute=59))
    assert spec.is_active(monday.replace(hour=23))
    assert spec.is_active(monday + timedelta(days=1, hours=7, minutes=29))
    assert not spec.is_active(monday + timedelta(days=1, hours=7, minutes=30))
    with pytest.raises(ValueError):
        rule(starts_at="23:00")
    with pytest.raises(ValueError):
        rule(threshold=28.55)
    low = rule(comparison="lte", threshold=16.0, hysteresis=1.2)
    assert not low.crossed_hysteresis(17.1) and low.crossed_hysteresis(17.2)


@pytest.mark.anyio
async def test_earlier_matching_temperature_rule_has_priority(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    vendor.state["indoorTemp"] = 30
    first = rule(consecutive_samples=1, action={"power": True, "temperature": 24})
    async with with_automation(tmp_path, clock, vendor) as service:
        older = service.store.save_rule(first)
        service.store.save_rule(rule(name="同阈值关机", consecutive_samples=1, action={"power": False}))
        for _ in range(3):
            clock.now += 10
            await service.poll()
        assert vendor.commands == [{"switchStatus": 1}, {"tempSet": 24}]
        service.store.save_rule(first.model_copy(update={"enabled": False}), older["id"])
        clock.now += 10
        await service.poll()
        assert vendor.commands[-1]["switchStatus"] == 0


@pytest.mark.anyio
async def test_manual_silence_and_both_pause_switches(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    vendor.state.update(indoorTemp=30, switchStatus=1)
    async with with_automation(tmp_path, clock, vendor) as service:
        automate = service.automation
        automate.change_settings(AutomationSettings(manual_silence_minutes=1))
        service.store.save_rule(rule())
        await service.control(Action(power=False))
        assert automate.state.silent_until == clock() + 60
        clock.now += 10
        await service.poll()
        assert service.store.rules()[0]["samples"] == 0
        automate.change_settings(AutomationSettings(pause_all=True, manual_silence_minutes=1))
        service.store.save_schedule(once(clock, 1), clock())
        clock.now += 1
        await service.tick()
        await service.poll()
        assert service.store.runs(1)[0]["status"] == "pending" and len(vendor.commands) == 1
        automate.change_settings(AutomationSettings(pause_temperature=True, manual_silence_minutes=1))
        await service.tick()
        assert vendor.commands[-1] == {"switchStatus": 1}
        await service.control(Action(power=False))
        clock.now += 61
        await service.poll()
        assert service.store.rules()[0]["samples"] == 0 and vendor.state["switchStatus"] == 0
        automate.change_settings(AutomationSettings(manual_silence_minutes=0))
        for _ in range(2):
            clock.now += 10
            await service.poll()
        assert automate.state.silent_until is None and vendor.commands[-1] == {"switchStatus": 1}


@pytest.mark.anyio
async def test_runtime_protection_waits_for_a_new_valid_sample_and_holds_temperature(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    vendor.state.update(indoorTemp=30, switchStatus=1)
    async with with_automation(tmp_path, clock, vendor) as service:
        service.store.save_rule(rule(consecutive_samples=1, cooldown_minutes=0))
        service.automation.change_settings(AutomationSettings(max_runtime_enabled=True, max_runtime_minutes=1))
        await service.poll()
        clock.now += 30
        await service.poll()
        clock.now += 30
        vendor.stale = True
        await service.poll()
        assert vendor.state["switchStatus"] == 1
        vendor.stale = False
        await service.poll()
        assert vendor.state["switchStatus"] == 0 and service.automation.state.protection_hold
        run = service.store.activity(5)[0]
        assert run["source"] == "runtime_protection" and run["status"] == "success"
        clock.now += 30
        await service.poll()
        assert vendor.state["switchStatus"] == 0
        vendor.state["indoorTemp"] = 26
        clock.now += 30
        await service.poll()
        assert not service.automation.state.protection_hold
        vendor.state["indoorTemp"] = 30
        clock.now += 30
        await service.poll()
        assert vendor.state["switchStatus"] == 1


@pytest.mark.anyio
async def test_runtime_does_not_count_an_unobserved_outage(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    vendor.state["switchStatus"] = 1
    async with with_automation(tmp_path, clock, vendor) as service:
        service.automation.change_settings(AutomationSettings(
            max_runtime_enabled=True, max_runtime_minutes=1, stale_after_seconds=70,
        ))
        await service.poll()
        clock.now += 71
        vendor.offline = True
        await service.poll()
        assert service.automation.state.on_since is None
        vendor.offline = False
        await service.poll()
        assert service.automation.state.on_since == clock() and not vendor.commands
        clock.now += 60
        await service.poll()
        assert vendor.commands[-1]["switchStatus"] == 0


@pytest.mark.anyio
async def test_temperature_and_manual_silence_survive_restart(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    vendor.state["indoorTemp"] = 30
    async with with_automation(tmp_path, clock, vendor) as service:
        service.automation.change_settings(AutomationSettings(stale_after_seconds=180))
        service.store.save_rule(rule())
        await service.poll()
        assert service.store.rules()[0]["samples"] == 1
    clock.now += 10
    async with with_automation(tmp_path, clock, vendor) as service:
        assert service.automation.settings.stale_after_seconds == 180
        assert service.store.rules()[0]["samples"] == 1
        await service.poll()
        assert service.store.rules()[0]["latched"] and vendor.state["switchStatus"] == 1
        await service.control(Action(power=False))
        silent_until = service.automation.state.silent_until
    clock.now += 10
    async with with_automation(tmp_path, clock, vendor) as service:
        assert service.automation.state.silent_until == silent_until
        await service.poll()
        assert vendor.state["switchStatus"] == 0 and service.store.activity(1)[0]["status"] == "success"


@pytest.mark.anyio
async def test_meter_today_and_rolling_with_reset_and_missing_values(tmp_path):
    morning = datetime(2026, 11, 30, 7, 0, tzinfo=ZONE).timestamp()
    clock = Clock(morning - 8 * 3600)
    vendor = Vendor(clock)
    async with with_automation(tmp_path, clock, vendor) as service:
        vendor.state["electricAmount"] = 100
        await service.refresh()
        assert service.status()["energy"]["last_24h_kwh"] is None
        for instant, reading in ((morning, 200), (morning + 600, 350)):
            clock.now = instant
            vendor.state["electricAmount"] = reading
            await service.refresh()
        assert service.status()["energy"] == {"current_kwh": 3.5, "today_kwh": 1.5, "last_24h_kwh": 2.5}
        for amount, delta in ((50, 0), (75, 0.25)):
            clock.now += 60
            vendor.state["electricAmount"] = amount
            await service.refresh()
            assert service.status()["energy"]["today_kwh"] == delta
        assert service.store.readings(1)[0]["energy_kwh"] == 0.75
        clock.now += 60
        vendor.state["electricAmount"] = None
        await service.refresh()
        assert all(value is None for value in service.status()["energy"].values())


@pytest.mark.anyio
async def test_automation_api_auth_crud_and_validation(tmp_path):
    clock = Clock()
    vendor = Vendor(clock)
    app = create_app(config(tmp_path), transport=httpx.MockTransport(vendor), background=False, clock=clock)
    headers = {"Authorization": f"Bearer {TOKEN}"}
    async with app.router.lifespan_context(app), httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url="http://testserver.local",
    ) as client:
        assert (await client.get("/api/automation")).status_code == 401
        payload = rule(action={"mode": "cool", "power": True, "temperature": 24}).model_dump(mode="json")
        assert (await client.post("/api/temperature-rules", json=payload)).status_code == 401
        assert (await client.post("/api/temperature-rules", headers=headers, json={**payload, "threshold": 1.23})).status_code == 422
        created = await client.post("/api/temperature-rules", headers=headers, json=payload)
        assert created.status_code == 201
        path = f"/api/temperature-rules/{created.json()['id']}"
        updated = await client.put(path, headers=headers, json={**payload, "enabled": False})
        assert updated.status_code == 200 and not updated.json()["enabled"]
        assert (await client.delete(path, headers=headers)).status_code == 204
        assert (await client.delete(path, headers=headers)).status_code == 404
        assert (await client.get("/api/temperature-rules", headers=headers)).json() == []
        spec = AutomationSettings(pause_temperature=True).model_dump()
        updated = await client.put("/api/automation", headers=headers, json=spec)
        assert updated.status_code == 200 and updated.json()["pause_temperature"]


@pytest.mark.anyio
async def test_webhooks_are_async_and_only_send_safe_event_fields(tmp_path, caplog):
    clock = Clock()
    vendor = Vendor(clock)
    vendor.state["indoorTemp"] = 30
    outgoing = asyncio.Queue()

    def receive(request):
        assert request.method == "POST" and "Authorization" not in request.headers and "Cookie" not in request.headers
        outgoing.put_nowait(request.content)
        return httpx.Response(500)

    app = create_app(config(tmp_path, webhook_url="https://webhook.example.test/hook"),
                     transport=httpx.MockTransport(vendor), webhook_transport=httpx.MockTransport(receive),
                     background=False, clock=clock, sleep=clock.sleep)
    async with app.router.lifespan_context(app):
        service = app.state.service
        service.automation.change_settings(AutomationSettings(max_runtime_enabled=True, max_runtime_minutes=1))
        service.store.save_rule(rule(name=f"{TOKEN} {IMEI}", consecutive_samples=1))
        await service.poll()
        clock.now += 30
        await service.poll()
        clock.now += 60
        await service.poll()
        vendor.offline = True
        clock.now += 301
        await service.poll()
        service.store.save_schedule(once(clock, 1, retry_window=15), clock())
        clock.now += 1
        await service.tick()
        clock.now += 16
        await service.tick()
        await service.poll()
        messages = [await asyncio.wait_for(outgoing.get(), 2) for _ in range(4)]
        assert [json.loads(message)["event"] for message in messages] == [
            "temperature", "runtime_protection", "device_stale", "schedule_failed",
        ]
        assert outgoing.empty()
        for raw in messages:
            assert TOKEN.encode() not in raw and IMEI.encode() not in raw
            assert set(json.loads(raw)) <= {"event", "outcome", "timestamp", "record_id"}
        assert "Webhook temperature 返回 HTTP 500" in caplog.text
        assert "schedule_failed" in caplog.text and "webhook.example.test" not in caplog.text
