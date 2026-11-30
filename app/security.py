import asyncio
import ipaddress
import math
import sqlite3
from collections import OrderedDict, defaultdict, deque

from starlette.responses import JSONResponse

AUTH_PATHS = {"/api/login", "/api/user-login"}
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
PROXIES = {"127.0.0.1", "::1"}
LOOPBACKS = tuple(map(ipaddress.ip_network, ("127.0.0.0/8", "::1/128")))
MAPPED = ipaddress.ip_network("::ffff:0:0/96")
SCHEMA = """
CREATE TABLE IF NOT EXISTS ip_bans (
    id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT UNIQUE NOT NULL,
    source TEXT NOT NULL, reason TEXT NOT NULL, created_at REAL NOT NULL,
    expires_at REAL, hit_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ip_bans_expiry ON ip_bans(source, expires_at);
CREATE TABLE IF NOT EXISTS security_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, happened_at REAL NOT NULL,
    ip TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ip_offenses (ip TEXT PRIMARY KEY, ended_at REAL NOT NULL);
"""


def address(value):
    if not isinstance(value, str) or not value or len(value) > 45 or "%" in value:
        raise ValueError("IP 格式无效")
    parsed = ipaddress.ip_address(value)
    return getattr(parsed, "ipv4_mapped", None) or parsed


def network(value):
    if "%" in value:
        raise ValueError("网段格式无效")
    if "/" not in value:
        parsed = address(value)
        return str(parsed), ipaddress.ip_network(parsed)
    parsed = ipaddress.ip_network(value, strict=False)
    if parsed.version == 6 and parsed.subnet_of(MAPPED):
        parsed = ipaddress.IPv4Network((parsed.network_address.ipv4_mapped, parsed.prefixlen - 96))
    if parsed.prefixlen == parsed.max_prefixlen:
        return str(parsed.network_address), parsed
    return str(parsed), parsed


def identify(scope, trust_cf):
    try:
        peer = address((scope.get("client") or (None,))[0])
    except ValueError:
        return None, False
    if trust_cf and str(peer) in PROXIES:
        values = [value for key, value in scope["headers"] if key == b"cf-connecting-ip"]
        if not values and scope["path"] == "/healthz":
            return peer, True
        if len(values) != 1:
            return None, False
        try:
            visitor = address(values[0].decode("ascii"))
        except (UnicodeError, ValueError):
            return None, False
        return (visitor, False) if not visitor.is_loopback else (None, False)
    return peer, str(peer) in PROXIES


class ExpiringMap:
    """Bound memory under IP churn. A full table rejects new keys until space expires."""

    def __init__(self, idle, capacity=8192):
        self.idle = idle
        self.capacity = capacity
        self.entries = OrderedDict()

    def get(self, key, now, default):
        while self.entries:
            oldest = next(iter(self.entries))
            if self.entries[oldest][0] + self.idle > now:
                break
            self.entries.popitem(last=False)
        previous = self.entries.pop(key, None)
        if previous is None and len(self.entries) >= self.capacity:
            return None
        value = previous[1] if previous else default
        self.entries[key] = (now, value)
        return value


class Security:
    def __init__(self, database, settings, clock):
        self.settings = settings
        self.clock = clock
        self.db = sqlite3.connect(database)
        self.db.row_factory = sqlite3.Row
        try:
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.executescript(SCHEMA)
            self.address_bans = {}
            self.network_bans = {}
            self._load_bans()
        except BaseException:
            self.db.close()
            raise
        self.hits = defaultdict(int)
        self.last_flush = clock()
        self.last_prune = self.last_flush
        self.buckets = ExpiringMap(180)
        self.enrollments = ExpiringMap(3600)
        self.failures = ExpiringMap(600)
        self.probes = ExpiringMap(60)
        self.floods = ExpiringMap(60)
        self.recent_events = ExpiringMap(30)
        self.event_window = deque(maxlen=120)

    def _load_bans(self):
        for row in self.db.execute("SELECT * FROM ip_bans WHERE expires_at IS NULL OR expires_at > ?", (self.clock(),)):
            self.cache_ban(row)

    def cache_ban(self, row):
        key, subnet = network(row["target"])
        entry = (row["id"], subnet, row["expires_at"])
        if subnet.prefixlen == subnet.max_prefixlen:
            self.address_bans[str(subnet.network_address)] = entry
        else:
            self.network_bans[key] = entry

    def prune(self, now):
        if now < self.last_prune + 60:
            return
        self.last_prune = now
        for table in (self.address_bans, self.network_bans):
            for key in [key for key, (_, _, expiry) in table.items() if expiry is not None and expiry <= now]:
                del table[key]
        with self.db:
            self.db.execute("DELETE FROM ip_bans WHERE source='auto' AND expires_at <= ?", (now - 86400,))

    def flush(self):
        if self.hits:
            with self.db:
                self.db.executemany("UPDATE ip_bans SET hit_count=hit_count+? WHERE id=?",
                                    [(count, key) for key, count in self.hits.items()])
            self.hits.clear()
        self.last_flush = self.clock()

    def close(self):
        try:
            self.flush()
        finally:
            self.db.close()

    def event(self, ip, kind, detail, *, sampled=False):
        now = self.clock()
        if sampled:
            last = self.recent_events.get((ip, kind, detail), now, [None])
            if last is None or (last[0] is not None and last[0] + 30 > now):
                return
            while self.event_window and self.event_window[0] <= now - 60:
                self.event_window.popleft()
            if len(self.event_window) == self.event_window.maxlen:
                return
            self.event_window.append(now)
            last[0] = now
        with self.db:
            self.db.execute("INSERT INTO security_events(happened_at, ip, kind, detail) VALUES (?, ?, ?, ?)",
                            (now, ip, kind, detail))
            self.db.execute("DELETE FROM security_events WHERE id <= last_insert_rowid() - 2000")

    def blocked(self, ip):
        if ip.is_loopback:
            return False
        now = self.clock()
        self.prune(now)
        entry = self.address_bans.get(str(ip))
        if not entry or (entry[2] is not None and entry[2] <= now):
            entry = next((row for row in self.network_bans.values()
                          if ip in row[1] and (row[2] is None or row[2] > now)), None)
        if entry is None:
            return False
        self.hits[entry[0]] += 1
        if now - self.last_flush >= 5:
            self.flush()
        self.event(str(ip), "blocked", "封禁拦截", sampled=True)
        return True

    def add_ban(self, target, source, reason, expiry):
        target, _ = network(target)
        self.flush()
        with self.db:
            row = self.db.execute("""INSERT INTO ip_bans(target, source, reason, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?) ON CONFLICT(target) DO UPDATE SET source=excluded.source,
                reason=excluded.reason, created_at=excluded.created_at, expires_at=excluded.expires_at
                RETURNING *""", (target, source, reason, self.clock(), expiry)).fetchone()
            if source == "auto":
                self.db.execute("INSERT INTO ip_offenses VALUES (?, ?) ON CONFLICT(ip) DO UPDATE SET ended_at=excluded.ended_at", (target, expiry))
                self.db.execute("DELETE FROM ip_offenses WHERE ended_at <= ?", (self.clock() - 86400,))
        self.cache_ban(row)
        return dict(row)

    def remove_ban(self, key):
        self.flush()
        with self.db:
            row = self.db.execute("DELETE FROM ip_bans WHERE id=? RETURNING target, source", (key,)).fetchone()
            if row and row["source"] == "auto":
                self.db.execute("UPDATE ip_offenses SET ended_at=min(ended_at, ?) WHERE ip=?", (self.clock(), row["target"]))
        if row:
            key, subnet = network(row["target"])
            if subnet.prefixlen == subnet.max_prefixlen:
                self.address_bans.pop(str(subnet.network_address), None)
            else:
                self.network_bans.pop(key, None)
        return row

    def view(self, ip):
        self.flush()
        return {"current_ip": ip, "bans": [dict(row) for row in self.db.execute(
            "SELECT * FROM ip_bans WHERE expires_at IS NULL OR expires_at > ? ORDER BY created_at DESC", (self.clock(),))],
            "events": [dict(row) for row in self.db.execute("SELECT * FROM security_events ORDER BY id DESC LIMIT 60")]}

    def auto_ban(self, ip, reason):
        if ip.is_loopback or self.blocked(ip):
            return
        now = self.clock()
        key = str(ip)
        prior = self.db.execute("SELECT ended_at FROM ip_offenses WHERE ip=?", (key,)).fetchone()
        duration = 86400 if prior and prior["ended_at"] + 86400 > now else 1800
        self.add_ban(key, "auto", reason, now + duration)
        self.event(key, "auto_ban", reason)

    def observe(self, ip, status, auth_request):
        if auth_request and status in {400, 401, 403, 422}:
            self.record(ip, self.failures, 600, self.settings.auth_failure_limit, "认证失败过多", "auth_failure")
        elif status in {401, 403, 404}:
            self.record(ip, self.probes, 60, 40, "未授权请求或路径探测过多", "probe")
        elif status == 429:
            self.record(ip, self.floods, 60, 30, "持续超过请求频率限制", "rate_limit")

    def record(self, ip, table, window, threshold, reason, kind):
        now = self.clock()
        samples = table.get(str(ip), now, deque(maxlen=threshold))
        self.event(str(ip), kind, reason, sampled=True)
        if samples is None:
            return
        while samples and samples[0] <= now - window:
            samples.popleft()
        samples.append(now)
        if len(samples) >= threshold and not ip.is_loopback:
            samples.clear()
            self.auto_ban(ip, reason)

    def throttle(self, key, burst, per_minute):
        now = self.clock()
        state = self.buckets.get(key, now, [burst, now])
        if state is None:
            return 60
        state[0] = min(burst, state[0] + max(0, now - state[1]) * per_minute / 60)
        state[1] = now
        if state[0] < 1:
            return max(1, math.ceil((1 - state[0]) * 60 / per_minute))
        state[0] -= 1
        return 0

    def check_enroll(self, ip, window=3600, limit=5):
        now = self.clock()
        samples = self.enrollments.get(str(ip), now, deque())
        if samples is None:
            return 60
        while samples and samples[0] <= now - window:
            samples.popleft()
        if len(samples) >= limit:
            return max(1, math.ceil(samples[0] + window - now))
        return 0

    def record_enroll(self, ip, window=3600):
        now = self.clock()
        samples = self.enrollments.get(str(ip), now, deque())
        if samples is None:
            return
        while samples and samples[0] <= now - window:
            samples.popleft()
        samples.append(now)

    @staticmethod
    def write_limits(path):
        if path in {"/api/control", "/api/refresh"}:
            return path, 5, 12
        return "write", 12, 30


class SecurityMiddleware:
    def __init__(self, app, settings):
        self.app = app
        self.settings = settings
        self.inflight = 0

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        ip, local = identify(scope, self.settings.trust_cf_header)
        path, method = scope["path"], scope["method"]
        security = scope["app"].state.security
        auth_request = path in AUTH_PATHS and method == "POST"

        async def reject(status, detail, retry=0):
            if ip is not None and status != 403:
                security.observe(ip, status, auth_request)
            headers = {"Retry-After": str(retry)} if retry else None
            await JSONResponse({"detail": detail}, status, headers=headers)(scope, receive, send)

        if ip is None:
            await reject(400, "无法识别请求来源")
            return
        scope.setdefault("state", {}).update(client_ip=ip, local_peer=local)
        if security.blocked(ip):
            await reject(403, "请求已被安全防护拦截")
            return
        if local and path == "/healthz" and method in {"GET", "HEAD"}:
            await self.app(scope, receive, send)
            return

        if auth_request:
            retry = security.throttle(("auth", str(ip)), 10, 6)
            if not retry:
                retry = security.throttle(("auth-total",), 30, 120)
        elif path.startswith("/api/") and method not in SAFE_METHODS:
            group, burst, rate = security.write_limits(path)
            retry = security.throttle(("ip", group, str(ip)), burst, rate)
        elif path.startswith("/api/"):
            retry = security.throttle(("api-read", str(ip)), 90, 240)
        elif path == "/" or path.startswith("/assets/"):
            retry = security.throttle(("public", str(ip)), 100, 240)
        else:
            retry = security.throttle(("other", str(ip)), 65, 120)
        if retry:
            await reject(429, "请求过于频繁，请稍后再试", retry)
            return

        lengths = [value for key, value in scope["headers"] if key == b"content-length"]
        if lengths and (len(lengths) != 1 or not lengths[0].isdigit() or len(lengths[0]) > 20):
            await reject(400, "请求长度无效")
            return
        if lengths and int(lengths[0]) > self.settings.max_request_bytes:
            await reject(413, "请求体过大")
            return
        if self.inflight >= self.settings.max_inflight:
            await reject(503, "服务繁忙，请稍后再试", 1)
            return

        self.inflight += 1
        try:
            data = bytearray()
            try:
                async with asyncio.timeout(10):
                    while True:
                        message = await receive()
                        if message["type"] == "http.disconnect":
                            return
                        chunk = message.get("body", b"")
                        if len(data) + len(chunk) > self.settings.max_request_bytes:
                            await reject(413, "请求体过大")
                            return
                        data.extend(chunk)
                        if not message.get("more_body"):
                            break
            except TimeoutError:
                await reject(408, "读取请求超时")
                return
            body = bytes(data)
            first = True

            async def replay():
                nonlocal first
                if first:
                    first = False
                    return {"type": "http.request", "body": body, "more_body": False}
                return await receive()

            async def observe_send(message):
                if message["type"] == "http.response.start":
                    security.observe(ip, message["status"], auth_request)
                await send(message)

            await self.app(scope, replay, observe_send)
        finally:
            self.inflight -= 1
