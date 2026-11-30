from datetime import datetime, time

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .models import Action, utc_iso
from .protocol import DeviceError


class AutomationSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pause_all: bool = False
    pause_temperature: bool = False
    manual_silence_minutes: int = Field(60, ge=0, le=1440)
    stale_after_seconds: int = Field(300, ge=30, le=86400)
    max_runtime_enabled: bool = False
    max_runtime_minutes: int = Field(240, ge=1, le=1440)


class TemperatureRule(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    name: str = Field(min_length=1, max_length=80)
    enabled: bool = True
    comparison: str = Field(pattern="^(gte|lte)$")
    threshold: float = Field(ge=-50, le=80, multiple_of=0.1)
    action: Action
    consecutive_samples: int = Field(2, ge=1, le=20)
    hysteresis: float = Field(1.0, ge=0, le=30, multiple_of=0.1)
    cooldown_minutes: int = Field(30, ge=0, le=1440)
    weekdays: list[int] = Field(default_factory=list, max_length=7)
    starts_at: time | None = None
    ends_at: time | None = None

    @model_validator(mode="after")
    def validate_window(self):
        self.name = self.name.strip()
        if not self.name:
            raise ValueError("请输入规则名称")
        if len(set(self.weekdays)) != len(self.weekdays) or any(day not in range(7) for day in self.weekdays):
            raise ValueError("请选择有效且不重复的星期，星期一为 0")
        if (self.starts_at is None) != (self.ends_at is None):
            raise ValueError("请输入完整的起止时间")
        if self.starts_at is not None and (
            self.starts_at.tzinfo is not None or self.ends_at.tzinfo is not None
            or self.starts_at == self.ends_at
        ):
            raise ValueError("起止时间需为不同的当地时间，全天请留空")
        return self

    def is_active(self, moment):
        weekday = moment.weekday()
        if self.starts_at is not None:
            clock = moment.time()
            if self.starts_at < self.ends_at:
                if not self.starts_at <= clock < self.ends_at:
                    return False
            elif clock < self.ends_at:
                weekday = (weekday - 1) % 7
            elif clock < self.starts_at:
                return False
        return self.enabled and (not self.weekdays or weekday in self.weekdays)

    def matches(self, temperature):
        return temperature >= self.threshold if self.comparison == "gte" else temperature <= self.threshold

    def crossed_hysteresis(self, temperature):
        # Convert the configured tenths once, avoiding floating-point subtraction at the boundary.
        difference = self.hysteresis if self.comparison == "gte" else -self.hysteresis
        boundary = round(self.threshold - difference, 1)
        if self.hysteresis == 0:
            return not self.matches(temperature)
        return temperature <= boundary if self.comparison == "gte" else temperature >= boundary


class RuleState(BaseModel):
    samples: int = 0
    last_trigger: float | None = None
    latched: bool = False


class AutomationState(BaseModel):
    silent_until: float | None = None
    last_report: int | None = None
    last_sample_at: float | None = None
    last_power_report: int | None = None
    last_power_sample_at: float | None = None
    on_since: float | None = None
    protection_hold: bool = False
    stale_since: float | None = None
    stale_notified: bool = False


def target_state(action):
    target = action.model_dump(exclude_none=True)
    if action.speed is not None and action.strong is None:
        target["strong"] = False
    if action.strong:
        target["speed"] = "auto"
    return target


def at_target(action, snapshot):
    return all(getattr(snapshot, key) == value for key, value in target_state(action).items())


class Automation:
    def __init__(self, store, default_age, notify, clock):
        self.store = store
        saved = store.config_value("automation_settings")
        self.settings = AutomationSettings.model_validate_json(saved) if saved else AutomationSettings(stale_after_seconds=default_age)
        self.state = AutomationState.model_validate_json(store.config_value("automation_state") or "{}")
        self.notify = notify
        self.clock = clock

    def view(self, now):
        return {
            **self.settings.model_dump(),
            "silent_until": utc_iso(self.state.silent_until) if self.state.silent_until and self.state.silent_until > now else None,
            "continuous_on_since": utc_iso(self.state.on_since),
            "protection_hold": self.state.protection_hold,
        }

    def change_settings(self, spec):
        if not spec.manual_silence_minutes:
            self.state.silent_until = None
        if not spec.max_runtime_enabled:
            self.state.protection_hold = False
        self.store.save_automation(self.state, config=spec, reset_samples=True)
        self.settings = spec

    def manual_control(self, now):
        minutes = self.settings.manual_silence_minutes
        self.state.silent_until = now + minutes * 60 if minutes else None
        self.state.protection_hold = False
        self.store.save_automation(self.state, reset_samples=True)

    def confirmed_off(self):
        if self.state.on_since is not None:
            self.state.on_since = None
            self.store.save_automation(self.state)

    def _track_link(self, now, snapshot, recent):
        state = self.state
        if recent:
            state.stale_since = None
            state.stale_notified = False
            return False
        if state.stale_since is None:
            state.stale_since = now
        age = self.settings.stale_after_seconds
        report = snapshot.device_timestamp if snapshot and snapshot.device_timestamp is not None else state.last_power_report
        elapsed_from_report = report is not None and report <= now and now - report > age
        if not state.stale_notified and (elapsed_from_report or now - state.stale_since >= age):
            state.stale_notified = True
            return True
        return False

    def _track_runtime(self, now, snapshot):
        state = self.state
        age = self.settings.stale_after_seconds
        seen = state.last_power_sample_at
        if seen is not None and now - seen > age:
            state.on_since = None
        if snapshot is None or (state.last_power_report is not None and snapshot.device_timestamp <= state.last_power_report):
            return False
        if state.last_power_report is not None and snapshot.device_timestamp - state.last_power_report > age:
            state.on_since = None
        state.last_power_report = snapshot.device_timestamp
        state.last_power_sample_at = now
        if not snapshot.power:
            state.on_since = None
        elif state.on_since is None:
            state.on_since = now
        return state.on_since is not None and now - state.on_since >= self.settings.max_runtime_minutes * 60

    def _temperature_rules(self, now, snapshot):
        rules = self.store.rule_entries()
        state, settings = self.state, self.settings
        temperature = snapshot.indoor_temperature if snapshot else None
        seen = state.last_sample_at
        gap = seen is not None and now - seen > settings.stale_after_seconds
        suppressed = settings.pause_all or settings.pause_temperature or (
            state.silent_until is not None and now < state.silent_until
        )
        if temperature is None:
            for _, _, runtime in rules:
                runtime.samples = 0
            return rules, None
        if state.last_report is not None and snapshot.device_timestamp <= state.last_report:
            if gap or suppressed:
                for _, _, runtime in rules:
                    runtime.samples = 0
            return rules, None
        gap = gap or (
            state.last_report is not None and snapshot.device_timestamp - state.last_report > settings.stale_after_seconds
        )
        state.last_report = snapshot.device_timestamp
        state.last_sample_at = now
        local = datetime.fromtimestamp(now, self.store.zone)
        candidate = None
        has_precedence = False
        active_power_demand = False
        for rule_id, spec, runtime in rules:
            active = spec.is_active(local)
            matched = active and spec.matches(temperature)
            active_power_demand |= matched and spec.action.power is True
            if runtime.latched and (
                spec.crossed_hysteresis(temperature)
                or now - runtime.last_trigger >= spec.cooldown_minutes * 60
            ):
                runtime.latched = False
                runtime.samples = 0
            if suppressed or gap or state.protection_hold or not matched or runtime.latched:
                runtime.samples = 0
            if matched and not (suppressed or state.protection_hold or runtime.latched):
                runtime.samples = min(runtime.samples + 1, spec.consecutive_samples)
                if not has_precedence and runtime.samples >= spec.consecutive_samples:
                    candidate = (rule_id, spec, runtime)
            has_precedence |= matched
        if state.protection_hold and not active_power_demand:
            state.protection_hold = False
        return rules, candidate

    async def evaluate(self, now, snapshot, apply):
        settings = self.settings
        recent = snapshot is not None and snapshot.freshness(now, settings.stale_after_seconds) == "recent"
        disconnected = self._track_link(now, snapshot, recent)
        known = snapshot if recent else None
        runtime_exceeded = self._track_runtime(now, known)
        rules, candidate = self._temperature_rules(now, known)
        event = None
        action = None
        if settings.max_runtime_enabled and not settings.pause_all and runtime_exceeded:
            action = Action(power=False)
            event = ("runtime_protection", "最长运行保护", action, {
                "max_runtime_minutes": settings.max_runtime_minutes,
                "continuous_on_since": utc_iso(self.state.on_since),
            })
            # Shut-down takes precedence over a temperature trigger on the same poll.
            for _, _, runtime in rules:
                runtime.samples = 0
        elif candidate is not None:
            rule_id, spec, runtime = candidate
            runtime.samples = 0
            runtime.last_trigger = now
            runtime.latched = True
            action = spec.action
            event = ("temperature", spec.name, action, {
                "rule_id": rule_id, "temperature": snapshot.indoor_temperature,
                "comparison": spec.comparison, "threshold": spec.threshold,
            })
        skipped = action is not None and at_target(action, snapshot)
        record = self.store.save_automation(self.state, rules, event=event, now=now, skipped=skipped)
        if disconnected:
            self.notify("device_stale", "stale", now)
        if event is None or skipped:
            return
        try:
            await apply(action, 45, initial=known)
        except DeviceError as exc:
            self.store.finish_automation(record, "failed", str(exc), self.state, self.clock())
            if event[0] == "temperature":
                self.notify(event[0], "failed", now, record)
        else:
            if event[0] == "runtime_protection":
                self.state.on_since = None
                self.state.protection_hold = True
            self.store.finish_automation(record, "success", None, self.state, self.clock())
            self.notify(event[0], "success", now, record)
