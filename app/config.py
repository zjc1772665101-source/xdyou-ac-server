import os
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from dotenv import load_dotenv


@dataclass(frozen=True, repr=False)
class Settings:
    imei: str
    admin_token: str
    database: Path
    device_label: str = "宿舍空调"
    timezone: str = "Asia/Shanghai"
    poll_seconds: int = 60
    max_state_age: int = 300
    session_seconds: int = 28800
    secure_cookie: bool = True
    webhook_url: str | None = None
    trust_cf_header: bool = False
    auth_failure_limit: int = 8
    max_request_bytes: int = 65536
    max_inflight: int = 32

    def __post_init__(self):
        if not re.fullmatch(r"[0-9]{15}", self.imei):
            raise ValueError("AC_IMEI 需要填写 15 位数字")
        if not re.fullmatch(r"[A-Za-z0-9_-]{32,256}", self.admin_token):
            raise ValueError("AC_ADMIN_TOKEN 需要填写 32–256 位随机 URL 安全字符")
        if not 10 <= self.poll_seconds <= 3600 or not 30 <= self.max_state_age <= 86400:
            raise ValueError("轮询间隔或设备上报有效期超出允许范围")
        if not 300 <= self.session_seconds <= 86400 or not self.device_label.strip():
            raise ValueError("会话有效期或设备名称无效")
        if not 3 <= self.auth_failure_limit <= 20 or not 1024 <= self.max_request_bytes <= 262144 or not 4 <= self.max_inflight <= 96:
            raise ValueError("安全防护配置超出允许范围")
        if self.webhook_url is not None:
            try:
                url = urlsplit(self.webhook_url)
                port = url.port
                valid = (url.scheme in {"https", "http"} and url.hostname and url.username is None
                         and url.password is None and not url.fragment)
                valid = valid and (port is None or 0 < port <= 65535) and not re.search(r"\s", self.webhook_url)
            except ValueError:
                valid = False
            if not valid:
                raise ValueError("WEBHOOK_URL 需要填写有效的 HTTP 或 HTTPS 地址")
        ZoneInfo(self.timezone)

    @classmethod
    def from_env(cls):
        load_dotenv(override=False)
        secure = os.getenv("AC_SECURE_COOKIE", "true").lower()
        trust_cf = os.getenv("AC_TRUST_CF_HEADER", "false").lower()
        if secure not in ("true", "false") or trust_cf not in ("true", "false"):
            raise ValueError("AC_SECURE_COOKIE 和 AC_TRUST_CF_HEADER 需要填写 true 或 false")
        return cls(
            imei=os.getenv("AC_IMEI", ""),
            admin_token=os.getenv("AC_ADMIN_TOKEN", ""),
            database=Path(os.getenv("AC_DATABASE", "data/ac.sqlite3")),
            device_label=os.getenv("AC_DEVICE_LABEL", "宿舍空调"),
            timezone=os.getenv("AC_TIMEZONE", "Asia/Shanghai"),
            poll_seconds=int(os.getenv("AC_POLL_SECONDS", "60")),
            max_state_age=int(os.getenv("AC_MAX_STATE_AGE", "300")),
            session_seconds=int(os.getenv("AC_SESSION_SECONDS", "28800")),
            secure_cookie=secure == "true",
            webhook_url=os.getenv("WEBHOOK_URL", "").strip() or None,
            trust_cf_header=trust_cf == "true",
            auth_failure_limit=int(os.getenv("AC_AUTH_FAILURE_LIMIT", "8")),
            max_request_bytes=int(os.getenv("AC_MAX_REQUEST_BYTES", "65536")),
            max_inflight=int(os.getenv("AC_MAX_INFLIGHT", "32")),
        )
