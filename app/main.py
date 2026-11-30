import asyncio
import hmac
import secrets
import time
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .accounts import AccountStore, SECRET_PATTERN, USER_COOKIE, derive_password
from .automation import AutomationSettings, TemperatureRule
from .config import Settings
from .models import Action, Schedule
from .protocol import DeviceClient, DeviceError
from .security import AUTH_PATHS, LOOPBACKS, Security, SecurityMiddleware, network
from .service import AirconService
from .store import Store
from .webhook import webhook_sender

STATIC = Path(__file__).parent / "static"
COOKIE = "xdyou_ac_session"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


class Login(BaseModel):
    token: str = Field(min_length=1, max_length=256)


class UserLogin(BaseModel):
    imei: str = Field(pattern=r"^[0-9]{15}$")
    password: str = Field(min_length=1, max_length=128)
    invite: str | None = Field(default=None, pattern=f"^{SECRET_PATTERN}$")
    enroll: bool = False


class BanSpec(BaseModel):
    target: str = Field(min_length=1, max_length=64)
    reason: str = Field(min_length=1, max_length=160)
    minutes: int | None = Field(default=None, ge=1, le=525600)


@dataclass
class UserRuntime:
    resources: AsyncExitStack
    deadline: float
    resumed_at: float
    service: AirconService | None = None
    requests: int = 0
    drained: asyncio.Event = field(default_factory=asyncio.Event)
    retired: bool = False

    def allowed(self, now):
        return not self.retired and now < self.deadline


class AdminAuth:
    def __init__(self, settings, clock):
        self.key = settings.admin_token.encode()
        self.clock = clock
        self.ttl = settings.session_seconds

    def matches_token(self, token):
        return hmac.compare_digest(self.key, token.encode())

    def signature(self, payload):
        return hmac.digest(self.key, payload.encode(), "sha256").hex()

    def issue(self):
        payload = f"{int(self.clock()) + self.ttl}.{secrets.token_hex(16)}"
        return f"{payload}.{self.signature(payload)}"

    def valid_cookie(self, raw):
        if not raw or len(raw) > 160:
            return False
        parts = raw.split(".")
        if len(parts) != 3 or not parts[0].isascii() or not parts[0].isdigit():
            return False
        expiry, nonce, signature = parts
        return (
            int(expiry) > self.clock()
            and hmac.compare_digest(signature.encode(), self.signature(f"{expiry}.{nonce}").encode())
        )

    @staticmethod
    def require_browser_header(request):
        if request.headers.get("X-AC-Request") != "1":
            raise HTTPException(403, "缺少管理端请求标头")

    def require(self, request: Request):
        scheme, _, token = request.headers.get("Authorization", "").partition(" ")
        if scheme.lower() == "bearer" and self.matches_token(token):
            return
        if not self.valid_cookie(request.cookies.get(COOKIE)):
            raise HTTPException(401, "请先登录管理端", headers={"WWW-Authenticate": "Bearer"})
        if request.method not in SAFE_METHODS:
            self.require_browser_header(request)


def create_app(settings=None, *, transport=None, webhook_transport=None, background=True, clock=time.time, sleep=asyncio.sleep):
    settings = settings or Settings.from_env()
    zone = ZoneInfo(settings.timezone)
    auth = AdminAuth(settings, clock)
    user_cookie_name = USER_COOKIE if settings.secure_cookie else "xdyou_ac_user_local"

    @asynccontextmanager
    async def lifespan(app):
        async with AsyncExitStack() as resources:
            accounts = AccountStore(settings.database)
            resources.callback(accounts.close)
            security = Security(accounts.directory / "security.sqlite3", settings, clock)
            resources.callback(security.close)
            app.state.security = security
            app.state.accounts = accounts
            app.state.password_gate = asyncio.Lock()
            app.state.user_services = {}
            notify = await resources.enter_async_context(webhook_sender(settings.webhook_url, webhook_transport))
            scheduler = AsyncIOScheduler(timezone=zone)
            runtimes = app.state.user_services
            retiring = set()

            async def build_service(closers, imei, database, runtime=None, **options):
                client = await closers.enter_async_context(httpx.AsyncClient(
                    timeout=httpx.Timeout(6, connect=5), trust_env=False, transport=transport))
                store = Store(database, imei, zone)
                closers.callback(store.close)
                if runtime is not None:
                    store.resume_entitlement(runtime.resumed_at)
                store.recover(clock())
                allowed = runtime.allowed if runtime else None
                return AirconService(DeviceClient(client, imei, clock, allowed=allowed), store,
                                    settings.max_state_age, clock=clock, sleep=sleep, allowed=allowed, **options)

            def schedule_service(service, job_id):
                start = datetime.now(zone)
                scheduler.add_job(service.tick, "interval", seconds=1, coalesce=True, max_instances=1,
                                  next_run_time=start, id=f"dispatch-{job_id}")
                scheduler.add_job(service.poll, "interval", seconds=settings.poll_seconds, coalesce=True,
                                  next_run_time=start, max_instances=1, id=f"refresh-{job_id}")

            service_gate = asyncio.Lock()

            async def close_runtime(runtime):
                await runtime.drained.wait()
                async with runtime.service.lock:
                    await runtime.resources.aclose()

            def retire(user_id, runtime):
                runtime.retired = True
                runtimes.pop(user_id)
                for prefix in ("dispatch", "refresh", "expire"):
                    job_id = f"{prefix}-{user_id}"
                    if scheduler.get_job(job_id):
                        scheduler.remove_job(job_id)
                if not runtime.requests:
                    runtime.drained.set()
                task = asyncio.create_task(close_runtime(runtime))
                retiring.add(task)
                task.add_done_callback(retiring.discard)
                return task

            async def expire_runtime(user_id, runtime):
                async with service_gate:
                    if runtimes.get(user_id) is not runtime:
                        return
                    if runtime.allowed(clock()):
                        schedule_expiry(user_id, runtime)
                        return
                    task = retire(user_id, runtime)
                await asyncio.shield(task)

            def schedule_expiry(user_id, runtime):
                run_date = datetime.now(zone) + timedelta(seconds=max(0, runtime.deadline - clock()))
                scheduler.add_job(expire_runtime, "date", args=(user_id, runtime), run_date=run_date,
                                  id=f"expire-{user_id}", replace_existing=True, misfire_grace_time=None)

            async def user_service(user_id, imei, *, use=False, required=True):
                async with service_gate:
                    now = clock()
                    lease = accounts.entitlement(user_id)
                    runtime = runtimes.get(user_id)
                    if not lease or lease["expires_at"] <= now:
                        if runtime:
                            retire(user_id, runtime)
                        if not required:
                            return None
                        raise HTTPException(401, "宿舍共享服务未开通或已结束")
                    if runtime is None:
                        async with AsyncExitStack() as closers:
                            runtime = UserRuntime(closers, lease["expires_at"], lease["resumed_at"])
                            database = accounts.directory / f"{user_id}.sqlite3"
                            runtime.service = await build_service(closers, imei, database, runtime)
                            runtime.resources = closers.pop_all()
                        runtimes[user_id] = runtime
                        if background:
                            schedule_service(runtime.service, user_id)
                            schedule_expiry(user_id, runtime)
                    if use:
                        runtime.requests += 1
                    return runtime

            app.state.ensure_user_service = user_service
            app.state.service = await build_service(resources, settings.imei, settings.database, notify=notify)
            try:
                if background:
                    schedule_service(app.state.service, "admin")
                for user in accounts.active_users(clock()):
                    if user["imei"] != settings.imei:
                        await user_service(user["id"], user["imei"], required=False)
                if background:
                    scheduler.start()
                yield
            finally:
                for user_id, runtime in list(runtimes.items()):
                    retire(user_id, runtime)
                if scheduler.running:
                    scheduler.shutdown(wait=False)
                    await asyncio.sleep(0)
                await asyncio.gather(*retiring)
                async with app.state.service.lock:
                    pass

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(SecurityMiddleware, settings=settings)
    app.mount("/assets", StaticFiles(directory=STATIC), name="assets")

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        result = await call_next(request)
        path = request.url.path
        if path == "/assets/three.js" or path.startswith("/assets/fonts/"):
            result.headers["Cache-Control"] = "public, max-age=604800"
        else:
            result.headers["Cache-Control"] = "no-store"
        result.headers["Content-Security-Policy"] = (
            "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; "
            "img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
        )
        result.headers["Referrer-Policy"] = "no-referrer"
        result.headers["X-Content-Type-Options"] = "nosniff"
        return result

    @app.exception_handler(RequestValidationError)
    async def bad_input(request, exc):
        if request.url.path in AUTH_PATHS:
            return JSONResponse({"detail": "身份验证失败"}, status_code=401)
        detail = [{"field": ".".join(map(str, item["loc"])), "message": item["msg"]} for item in exc.errors()]
        return JSONResponse({"detail": detail}, status_code=422)

    @app.get("/")
    async def home():
        return FileResponse(STATIC / "index.html")

    @app.api_route("/healthz", methods=["GET", "HEAD"], include_in_schema=False)
    async def health(request: Request):
        if not request.state.local_peer:
            raise HTTPException(404, "未找到页面")
        return Response(status_code=204)

    @app.post("/api/login", status_code=204)
    async def login(login: Login, request: Request, response: Response):
        auth.require_browser_header(request)
        if not auth.matches_token(login.token):
            raise HTTPException(401, "身份验证失败")
        response.set_cookie(COOKIE, auth.issue(), max_age=auth.ttl, secure=settings.secure_cookie,
                            httponly=True, samesite="strict")
        request.app.state.accounts.revoke(request.cookies.get(user_cookie_name))
        response.delete_cookie(user_cookie_name, secure=settings.secure_cookie, httponly=True, samesite="strict")

    @app.post("/api/user-login", status_code=204)
    async def user_login(login: UserLogin, request: Request, response: Response):
        auth.require_browser_header(request)
        accounts = request.app.state.accounts
        if request.app.state.password_gate.locked():
            raise HTTPException(429, "尝试过于频繁，请稍后再试", headers={"Retry-After": "1"})
        async with request.app.state.password_gate:
            user = accounts.user(login.imei)
            salt = user["salt"] if user else secrets.token_bytes(16)
            password = await asyncio.to_thread(derive_password, login.password, salt)
            now = clock()
            deadline = accounts.code_deadline(login.invite, now) if login.invite is not None else None
            if login.invite is not None and deadline is None:
                raise HTTPException(401, "身份验证失败")
            if login.imei == settings.imei:
                raise HTTPException(401, "身份验证失败")
            if user is None:
                if deadline is None or len(login.password) < 8:
                    raise HTTPException(401, "身份验证失败")
                retry = request.app.state.security.check_enroll(request.state.client_ip)
                if retry:
                    raise HTTPException(429, "同一 IP 开通过于频繁，请稍后再试", headers={"Retry-After": str(retry)})
                user_id = accounts.enroll(login.imei, salt, password, deadline, now)
                if user_id is None:
                    raise HTTPException(429, "当前共享服务名额已满", headers={"Retry-After": "300"})
                if user_id is False:
                    raise HTTPException(401, "身份验证失败")
                request.app.state.security.record_enroll(request.state.client_ip)
            else:
                if not hmac.compare_digest(password, user["password"]):
                    raise HTTPException(401, "身份验证失败")
                user_id = user["id"]
                if deadline is not None:
                    accounts.grant(user_id, deadline, now)
            runtime = await request.app.state.ensure_user_service(user_id, login.imei)
            now = clock()
            if not runtime.allowed(now):
                raise HTTPException(401, "宿舍共享服务已结束")
            accounts.revoke(request.cookies.get(user_cookie_name))
            response.set_cookie(user_cookie_name, accounts.issue_session(user_id, now, runtime.deadline),
                                max_age=max(1, int(runtime.deadline - now)),
                                secure=settings.secure_cookie, httponly=True, samesite="strict")
        response.delete_cookie(COOKIE, secure=settings.secure_cookie, httponly=True, samesite="strict")

    def limit_device(request, owner):
        if request.method not in SAFE_METHODS:
            security = request.app.state.security
            group, burst, rate = security.write_limits(request.url.path)
            retry = security.throttle(("device", group, owner), burst, rate)
            if retry:
                raise HTTPException(429, "该设备的请求过于频繁，请稍后再试", headers={"Retry-After": str(retry)})

    async def require(request: Request):
        scheme, _, token = request.headers.get("Authorization", "").partition(" ")
        if scheme.lower() == "bearer" and auth.matches_token(token):
            limit_device(request, "admin")
            return
        user_cookie = request.cookies.get(user_cookie_name)
        expected = request.headers.get("X-AC-Context")
        if user_cookie is None:
            auth.require(request)
            if expected is not None and expected != "admin":
                raise HTTPException(409, "此页面的设备会话已改变，请重新打开")
            limit_device(request, "admin")
            return
        user = request.app.state.accounts.authenticate(user_cookie, clock())
        if user is None or user["imei"] == settings.imei:
            raise HTTPException(401, "请先登录管理端", headers={"WWW-Authenticate": "Bearer"})
        if request.method not in SAFE_METHODS:
            auth.require_browser_header(request)
            if expected is None:
                raise HTTPException(403, "缺少设备会话标头")
        if expected is not None and expected != user["id"]:
            raise HTTPException(409, "此页面的设备会话已改变，请重新打开")
        request.state.device_user = user
        limit_device(request, user["id"])

    async def require_admin(request: Request):
        scheme, _, token = request.headers.get("Authorization", "").partition(" ")
        if not (scheme.lower() == "bearer" and auth.matches_token(token)):
            if request.cookies.get(user_cookie_name) or not auth.valid_cookie(request.cookies.get(COOKIE)):
                raise HTTPException(403, "仅管理员可访问安全防护")
            if request.headers.get("X-AC-Context", "admin") != "admin":
                raise HTTPException(403, "仅管理员可访问安全防护")
            if request.method not in SAFE_METHODS:
                auth.require_browser_header(request)
        limit_device(request, "admin")

    admin = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])

    @admin.get("/security")
    async def security_overview(request: Request):
        return request.app.state.security.view(str(request.state.client_ip))

    @admin.post("/bans", status_code=201)
    async def ban(spec: BanSpec, request: Request):
        try:
            target, subnet = network(spec.target.strip())
        except ValueError:
            raise HTTPException(422, "请输入有效的 IPv4、IPv6 或 CIDR 网段") from None
        ip = request.state.client_ip
        if ip in subnet or any(subnet.version == local.version and subnet.overlaps(local) for local in LOOPBACKS):
            raise HTTPException(422, "不能封禁当前来源 IP 或本机回环地址")
        reason = " ".join(spec.reason.split())
        if not reason:
            raise HTTPException(422, "请填写封禁原因")
        security = request.app.state.security
        row = security.add_ban(target, "manual", reason, clock() + spec.minutes * 60 if spec.minutes else None)
        security.event(str(ip), "manual_ban", target)
        return row

    @admin.delete("/bans/{ban_id}", status_code=204)
    async def unban(ban_id: int, request: Request):
        security = request.app.state.security
        row = security.remove_ban(ban_id)
        if row is None:
            raise HTTPException(404, "封禁记录不存在")
        security.event(str(request.state.client_ip), "unban", row["target"])

    app.include_router(admin)

    router = APIRouter(prefix="/api", dependencies=[Depends(require)])

    async def service(request: Request):
        user = getattr(request.state, "device_user", None)
        if user is None:
            yield request.app.state.service
            return
        runtime = await request.app.state.ensure_user_service(user["id"], user["imei"], use=True)
        request.state.entitlement_deadline = runtime.deadline
        try:
            yield runtime.service
        finally:
            runtime.requests -= 1
            if runtime.retired and not runtime.requests:
                runtime.drained.set()

    @router.post("/logout", status_code=204)
    async def logout(request: Request, response: Response):
        request.app.state.accounts.revoke(request.cookies.get(user_cookie_name))
        response.delete_cookie(user_cookie_name, secure=settings.secure_cookie, httponly=True, samesite="strict")
        response.delete_cookie(COOKIE, secure=settings.secure_cookie, httponly=True, samesite="strict")

    @router.get("/status")
    async def status(request: Request, ac=Depends(service)):
        user = getattr(request.state, "device_user", None)
        label = "我的宿舍空调" if user else settings.device_label
        return {"label": label, "context": user["id"] if user else "admin", "timezone": settings.timezone,
                "entitlement_expires_at": getattr(request.state, "entitlement_deadline", None), **ac.status()}

    @router.post("/refresh")
    async def refresh(ac=Depends(service)):
        return await ac.refresh()

    @router.post("/control")
    async def control(action: Action, ac=Depends(service)):
        try:
            return await ac.control(action)
        except DeviceError as exc:
            raise HTTPException(502, str(exc)) from None

    @router.get("/history")
    async def history(limit: int = Query(48, ge=1, le=240), ac=Depends(service)):
        return ac.store.readings(limit)

    @router.get("/runs")
    async def runs(limit: int = Query(20, ge=1, le=50), ac=Depends(service)):
        return ac.store.activity(limit)

    @router.get("/automation")
    async def automation(ac=Depends(service)):
        return ac.automation.view(clock())

    @router.put("/automation")
    async def update_automation(spec: AutomationSettings, ac=Depends(service)):
        async with ac.lock:
            ac.automation.change_settings(spec)
            return ac.automation.view(clock())

    @router.get("/temperature-rules")
    async def temperature_rules(ac=Depends(service)):
        return ac.store.rules()

    @router.post("/temperature-rules", status_code=201)
    async def create_temperature_rule(spec: TemperatureRule, ac=Depends(service)):
        async with ac.lock:
            return ac.store.save_rule(spec)

    @router.put("/temperature-rules/{rule_id}")
    async def update_temperature_rule(rule_id: int, spec: TemperatureRule, ac=Depends(service)):
        async with ac.lock:
            entry = ac.store.save_rule(spec, rule_id)
            if entry is None:
                raise HTTPException(404, "温控规则不存在")
            return entry

    @router.delete("/temperature-rules/{rule_id}", status_code=204)
    async def delete_temperature_rule(rule_id: int, ac=Depends(service)):
        async with ac.lock:
            if not ac.store.delete_rule(rule_id):
                raise HTTPException(404, "温控规则不存在")

    @router.get("/schedules")
    async def schedules(ac=Depends(service)):
        return ac.store.schedules()

    async def save(spec, ac, schedule_id=None):
        async with ac.lock:
            now = clock()
            if spec.kind == "once" and spec.enabled and spec.next_after(now, zone) is None:
                raise HTTPException(422, "单次任务必须安排在未来")
            entry = ac.store.save_schedule(spec, now, schedule_id)
        if entry is None:
            raise HTTPException(404, "定时任务不存在")
        return entry

    @router.post("/schedules", status_code=201)
    async def create_schedule(spec: Schedule, ac=Depends(service)):
        return await save(spec, ac)

    @router.put("/schedules/{schedule_id}")
    async def update_schedule(schedule_id: int, spec: Schedule, ac=Depends(service)):
        return await save(spec, ac, schedule_id)

    @router.delete("/schedules/{schedule_id}", status_code=204)
    async def delete_schedule(schedule_id: int, ac=Depends(service)):
        async with ac.lock:
            if not ac.store.delete_schedule(schedule_id):
                raise HTTPException(404, "定时任务不存在")

    app.include_router(router)
    return app
