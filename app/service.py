import asyncio
import time

from .automation import Automation, at_target
from .models import Action, Snapshot, utc_iso
from .protocol import DeviceError, requested_commands
from .webhook import disabled


class AirconService:
    def __init__(self, device, store, max_age, *, clock=time.time, sleep=asyncio.sleep, notify=disabled, allowed=None):
        self.device = device
        self.store = store
        self.clock = clock
        self.sleep = sleep
        self.notify = notify
        self.allowed = allowed
        self.lock = asyncio.Lock()
        self.automation = Automation(store, max_age, notify, clock)

    async def _read(self):
        try:
            state = await self.device.state()
        except DeviceError as exc:
            self.store.add_reading(self.clock(), error=str(exc))
            return None
        self.store.add_reading(self.clock(), state=state)
        return state

    async def refresh(self):
        async with self.lock:
            await self._read()
            return self.status()

    async def poll(self):
        async with self.lock:
            if self.allowed is not None and not self.allowed(self.clock()):
                return
            state = await self._read()
            if self.allowed is not None and not self.allowed(self.clock()):
                return
            await self.automation.evaluate(self.clock(), state, self._apply)

    def status(self):
        recent = self.store.latest_reading()
        last_state = self.store.latest_reading(successful=True)
        snapshot = Snapshot.model_validate(last_state["state"]) if last_state else None
        return {
            "last_check_at": recent["observed_at"] if recent else None,
            "last_error": recent["error"] if recent else None,
            "device_report_at": utc_iso(snapshot.device_timestamp)
            if snapshot and snapshot.device_timestamp is not None
            and 0 <= snapshot.device_timestamp <= 253402300799 else None,
            "freshness": snapshot.freshness(self.clock(), self.automation.settings.stale_after_seconds) if snapshot else "unknown",
            "state": last_state["state"] if last_state else None,
            "energy": self.store.energy(self.clock(), last_state),
        }

    def is_recent(self, state):
        return state.freshness(self.clock(), self.automation.settings.stale_after_seconds) == "recent"

    async def _confirm(self, command, previous):
        reason = "设备回读与指令不一致"
        for attempt in range(12):
            if attempt:
                await self.sleep(0.3)
            if self.allowed is not None and not self.allowed(self.clock()):
                raise DeviceError("使用权限已到期")
            try:
                observed = await self.device.state()
            except DeviceError as exc:
                reason = str(exc)
                continue
            if not self.is_recent(observed):
                reason = "设备上报过期或缺少有效时间"
                continue
            if (previous.device_timestamp is not None and self.is_recent(previous)
                    and observed.device_timestamp < previous.device_timestamp):
                reason = "设备回读时间早于指令前的状态"
                continue
            if command.matches(observed):
                return observed
            reason = "设备回读与指令不一致"
        raise DeviceError(reason)

    async def _apply(self, action, timeout, *, initial=None):
        try:
            async with asyncio.timeout(timeout):
                if initial is not None and not self.is_recent(initial):
                    raise DeviceError("设备上报已过期，取消本次自动控制")
                state = initial if initial is not None else await self.device.state()
                if not (self.is_recent(state) and at_target(action, state)):
                    for field, command in requested_commands(action):
                        if self.is_recent(state) and (
                            command.matches(state) or (field == "mode" and state.mode == action.mode)
                        ):
                            continue
                        await self.device.command(command.payload)
                        state = await self._confirm(command, state)
                if not self.is_recent(state) or not at_target(action, state):
                    raise DeviceError("最终回读未达到目标状态")
        except TimeoutError:
            reason = "设备响应超时，操作未确认"
        except DeviceError as exc:
            reason = str(exc)
        else:
            self.store.add_reading(self.clock(), state=state)
            if action.power is False:
                self.automation.confirmed_off()
            return
        self.store.add_reading(self.clock(), error=reason)
        raise DeviceError(reason)

    async def control(self, action):
        async with self.lock:
            self.automation.manual_control(self.clock())
            await self._apply(action, 45)
            return self.status()

    async def tick(self):
        async with self.lock:
            now = self.clock()
            if self.allowed is not None and not self.allowed(now):
                return
            self.store.enqueue_due(now)
            expired = []
            run = self.store.start_attempt(now, allow_start=not self.automation.settings.pause_all, expired=expired)
            for run_id in expired:
                self.notify("schedule_failed", "failed", now, run_id)
            if run is None:
                return
            reason = None
            try:
                await self._apply(Action.model_validate_json(run["action"]), min(45, run["deadline"] - now))
            except DeviceError as exc:
                reason = str(exc)
            ended = self.clock()
            status = self.store.finish_attempt(run, ended, reason)
            if status == "failed":
                self.notify("schedule_failed", status, ended, run["id"])
