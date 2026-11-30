from datetime import UTC, datetime, time, timedelta
from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Mode(StrEnum):
    FAN = "fan"
    HEAT = "heat"
    COOL = "cool"
    DRY = "dry"
    AUTO = "auto"


class Speed(StrEnum):
    AUTO = "auto"
    SILENT = "silent"
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class Action(BaseModel):
    model_config = ConfigDict(extra="forbid")

    power: bool | None = None
    mode: Mode | None = None
    temperature: int | None = Field(None, ge=18, le=32, strict=True)
    speed: Speed | None = None
    swing: bool | None = None
    strong: bool | None = None
    heating: bool | None = None

    @model_validator(mode="after")
    def validate_combination(self):
        fields = self.model_dump(exclude_none=True)
        if not fields:
            raise ValueError("至少选择一个控制项")
        if self.power is False and len(fields) > 1:
            raise ValueError("关机需要作为独立动作")
        if self.strong and self.speed not in (None, Speed.AUTO):
            raise ValueError("强力模式使用自动风速")
        return self


class Schedule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=80)
    kind: str = Field(pattern="^(daily|weekly|once)$")
    clock: time | None = None
    weekdays: list[int] = Field(default_factory=list, max_length=7)
    at: datetime | None = None
    action: Action
    retry_window: int = Field(900, ge=15, le=43200)
    retry_interval: int = Field(30, ge=5, le=3600)
    enabled: bool = True

    @model_validator(mode="after")
    def validate_schedule(self):
        self.name = self.name.strip()
        if not self.name:
            raise ValueError("请输入任务名称")
        if self.retry_interval >= self.retry_window:
            raise ValueError("重试间隔必须小于重试窗口")
        if self.kind == "once":
            if self.at is None or self.at.utcoffset() is None or self.clock or self.weekdays:
                raise ValueError("单次任务需要一个带时区的触发时间")
        elif self.at is not None or self.clock is None or self.clock.tzinfo is not None:
            raise ValueError("重复任务需要一个当地时间")
        elif self.kind == "daily" and self.weekdays:
            raise ValueError("每日任务无需指定星期")
        elif self.kind == "weekly" and (
            not self.weekdays or len(set(self.weekdays)) != len(self.weekdays)
            or any(day not in range(7) for day in self.weekdays)
        ):
            raise ValueError("请选择有效且不重复的星期，星期一为 0")
        return self

    def next_after(self, moment, zone):
        if self.kind == "once":
            return self.at.timestamp() if self.at.timestamp() > moment else None
        date = datetime.fromtimestamp(moment, zone).date()
        for offset in range(8):
            day = date + timedelta(days=offset)
            if self.kind == "weekly" and day.weekday() not in self.weekdays:
                continue
            candidate = datetime.combine(day, self.clock, zone)
            epoch = candidate.timestamp()
            # Skip nonexistent wall times and choose the first occurrence of a repeated one.
            if datetime.fromtimestamp(epoch, zone).replace(tzinfo=None) != candidate.replace(tzinfo=None):
                continue
            if epoch > moment:
                return epoch
        return None


class Snapshot(BaseModel):
    power: bool
    mode: Mode
    temperature: int
    indoor_temperature: float | None
    speed: Speed
    swing: bool
    strong: bool
    heating: bool
    electric_amount: float | None
    device_timestamp: int | None
    error_code: str | None
    observed_at: float

    def freshness(self, now, max_age):
        if self.device_timestamp is None or self.device_timestamp > now + 60:
            return "unknown"
        return "recent" if now - self.device_timestamp <= max_age else "stale"


def utc_iso(epoch):
    return datetime.fromtimestamp(epoch, UTC).isoformat() if epoch is not None else None
