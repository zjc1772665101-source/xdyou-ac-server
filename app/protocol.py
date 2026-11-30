# Protocol adapter derived from the XDYou aircon implementation by the Traintime PDA contributors.
# SPDX-License-Identifier: MPL-2.0

import math
import re
import time
from dataclasses import dataclass

import httpx

from .models import Mode, Snapshot, Speed

HOST = "https://gxkt.juhaolian.cn"
STATE = "/api/device/direct/state"
COMMAND = "/api/device/direct/command"
HEADERS = {
    "Content-Type": "application/json",
    "User-Agent": (
        "Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 "
        "MicroMessenger/8.0.73(0x18004939) NetType/WIFI Language/zh_CN"
    ),
}
MODES = tuple(Mode)
SPEEDS = tuple(Speed)


class DeviceError(Exception):
    pass


def safe_text(value):
    return re.sub(r"[0-9]{15,}", "[已隐藏]", " ".join(str(value).split()))[:160]


def numeric(body, field, *, integer=False, nullable=False):
    value = body.get(field)
    if nullable and value is None:
        return None
    if type(value) not in (int, float) or abs(value) > 10**15 or not math.isfinite(value):
        raise DeviceError(f"设备字段 {field} 无效")
    return int(value) if integer else float(value)


def read_enum(body, field, members):
    value = numeric(body, field)
    if value not in range(len(members)):
        raise DeviceError(f"设备字段 {field} 无效")
    return members[int(value)]


def read_switch(body, field):
    value = numeric(body, field)
    if value not in (0, 1):
        raise DeviceError(f"设备字段 {field} 无效")
    return value == 1


class DeviceClient:
    def __init__(self, client, imei, clock=time.time, *, allowed=None):
        self.client = client
        self.imei = imei
        self.clock = clock
        self.allowed = allowed

    async def request(self, method, endpoint, **kwargs):
        if self.allowed is not None and not self.allowed(self.clock()):
            raise DeviceError("使用权限已到期")
        # The upstream client is stateless, even if a response sets a cookie.
        self.client.cookies.clear()
        try:
            response = await self.client.request(
                method, HOST + endpoint, headers=HEADERS, follow_redirects=False, **kwargs
            )
            response.raise_for_status()
            body = response.json()
        except httpx.HTTPStatusError as exc:
            raise DeviceError(f"上游 HTTP {exc.response.status_code}") from None
        except httpx.TimeoutException:
            raise DeviceError("连接设备平台超时") from None
        except httpx.RequestError:
            raise DeviceError("无法连接设备平台") from None
        except ValueError:
            raise DeviceError("上游未返回有效 JSON") from None
        finally:
            self.client.cookies.clear()
        if not isinstance(body, dict):
            raise DeviceError("上游响应格式错误")
        if body.get("success") is not True:
            raise DeviceError(safe_text(body.get("message") or "设备平台拒绝了请求"))
        return body.get("result")

    async def state(self):
        result = await self.request("GET", STATE, params={"imei": self.imei})
        if not isinstance(result, dict):
            raise DeviceError("返回结果不是设备状态")
        if result.get("imei") != self.imei:
            raise DeviceError("上游回报的设备编号与配置不符")
        error_code = result.get("errCode")
        if error_code is not None and not isinstance(error_code, str):
            raise DeviceError("设备字段 errCode 无效")
        return Snapshot(
            power=read_switch(result, "switchStatus"),
            mode=read_enum(result, "runMode", MODES),
            temperature=numeric(result, "tempSet", integer=True),
            indoor_temperature=numeric(result, "indoorTemp", nullable=True),
            speed=read_enum(result, "windSpeed", SPEEDS),
            swing=read_switch(result, "verticalSwing"),
            strong=read_switch(result, "strongMode"),
            heating=read_switch(result, "electricHeating"),
            electric_amount=numeric(result, "electricAmount", nullable=True),
            device_timestamp=numeric(result, "timestamp", integer=True, nullable=True),
            error_code=safe_text(error_code) if error_code is not None else None,
            observed_at=self.clock(),
        )

    async def command(self, payload):
        await self.request("POST", COMMAND, json={**payload, "imei": self.imei})


@dataclass(frozen=True)
class Command:
    payload: dict
    expected: dict

    def matches(self, state):
        return all(getattr(state, name) == value for name, value in self.expected.items())


def mode_command(mode):
    temperature = {Mode.HEAT: 23, Mode.COOL: 26}.get(mode, 25)
    speed = Speed.MEDIUM if mode == Mode.FAN else Speed.AUTO
    return Command(
        {
            "runMode": str(MODES.index(mode)), "indoorClean": 0, "outdoorClean": 0,
            "strongMode": 0, "electricHeating": 0, "tempView": temperature,
            "tempSet": temperature, "windSpeed": SPEEDS.index(speed),
        },
        {"mode": mode, "temperature": temperature, "speed": speed, "strong": False, "heating": False},
    )


def requested_commands(action):
    if action.power is not None:
        payload = {"switchStatus": int(action.power)}
        if not action.power:
            payload.update(indoorClean=0, outdoorClean=0, electricHeating=0)
        yield "power", Command(payload, {"power": action.power})
    if action.mode is not None:
        yield "mode", mode_command(action.mode)
    if action.temperature is not None:
        yield "temperature", Command({"tempSet": action.temperature}, {"temperature": action.temperature})
    if action.speed is not None:
        yield "speed", Command(
            {"windSpeed": str(SPEEDS.index(action.speed)), "strongMode": 0},
            {"speed": action.speed, "strong": False},
        )
    if action.swing is not None:
        yield "swing", Command({"verticalSwing": int(action.swing)}, {"swing": action.swing})
    if action.strong is not None:
        payload = {"strongMode": int(action.strong)}
        expected = {"strong": action.strong}
        if action.strong:
            payload["windSpeed"] = 0
            expected["speed"] = Speed.AUTO
        yield "strong", Command(payload, expected)
    if action.heating is not None:
        yield "heating", Command({"electricHeating": int(action.heating)}, {"heating": action.heating})
