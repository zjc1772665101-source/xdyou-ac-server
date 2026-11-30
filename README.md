简体中文 | [English](README.en.md)

# XDYou 宿舍空调管理服务

在 Linux 上自托管的宿舍空调管理服务。它使用 XDYou `v1.6.8` 的聚皓联 HTTPS 协议，提供中文网页遥控、自动化和用电记录。桌面端在 WebGL2 场景中显示液态玻璃控制台，手机端提供竖屏遥控和底部功能抽屉。

- **实时遥控**，可调温度、模式、风速、扫风、强力和辅助电热。制冷与制热会改变场景光影。
- **四个 3D 景致**，可切换经典海湾、活态海湾、深海折纸帆船和极境空间，也可进入沉浸观景模式。
- **自动化与用电数据**，支持定时断电重试、室温规则、最长运行保护，以及温度和用电历史。
- **独立宿舍账户**，管理员可签发一个全站共用、有效期 30 天的开通码。访客可直接访问 `/?demo=1` 体验浏览器本地模拟。

## 桌面与手机演示

下方画面均录自访客演示。空调读数、任务与控制结果由浏览器模拟。

| 桌面端 | 手机端 |
| :---: | :---: |
| <img src="docs/media/desktop-demo.gif" width="660" alt="桌面访客演示，切换四个景致、制冷和制热，并打开数据抽屉"> | <img src="docs/media/mobile-demo.gif" width="180" alt="手机竖屏访客演示，调节温度、切换海湾景致并打开定时计划"> |
| 四个景致、冷暖光影和液态玻璃控制台 | 竖屏 3D 空调、调温与定时抽屉 |

### 截图画廊

| 桌面端 | 手机端 |
| :---: | :---: |
| <img src="docs/media/desktop-cooling.png" width="660" alt="经典海湾中的桌面制冷控制台"> | <img src="docs/media/mobile-console.png" width="180" alt="极境空间中的手机遥控主屏与 3D 空调"> |
| 经典海湾 · 制冷控制台 | 极境空间 · 竖屏遥控主屏 |
| <img src="docs/media/desktop-heating.png" width="660" alt="活态海湾中的桌面制热控制台"> | <img src="docs/media/mobile-schedule.png" width="180" alt="活态海湾背景上的手机定时计划抽屉"> |
| 活态海湾 · 制热控制台 | 定时计划 · 底部抽屉 |

<img src="docs/media/desktop-energy.png" width="844" alt="桌面数据抽屉显示用电趋势和执行日志区">

桌面数据抽屉可在温度与用电曲线间切换，并查看执行日志。

## 配置

从机身标签或 XDYou 的「设置 → 账号 → 空调 IMEI」取得有权控制的设备编号，也可读取有权限查看的机身二维码。XDYou 对空调使用 IMEI，无需提供西电账号、密码或微信令牌。上游以 IMEI 定位设备，请像凭据一样保管。

在项目根目录准备仓库之外的本地配置文件，然后填入设备编号与新生成的管理令牌。

```bash
mkdir -p "$HOME/.config/xdyou-ac"
export AC_ENV_FILE="$HOME/.config/xdyou-ac/local.conf"
install -m 600 .env.example "$AC_ENV_FILE"
python3 -c 'import secrets; print(secrets.token_urlsafe(32))'
```

| 环境变量 | 值 |
| --- | --- |
| `AC_IMEI` | 必填，管理端专用设备的 15 位编号。 |
| `AC_ADMIN_TOKEN` | 必填，使用上面的命令生成，须为 32–256 个 URL 安全字符。面板登录和 API Bearer 共用。 |
| `AC_DEVICE_LABEL` | 显示名，默认「宿舍空调」。 |
| `AC_TIMEZONE` | 重复任务和面板显示时区，默认 `Asia/Shanghai`。单次任务 API 接收带偏移量的 ISO 8601 时间，面板单次输入使用浏览器时区。 |
| `AC_DATABASE` | SQLite 路径。Compose 固定写入 `/data` 卷。systemd 使用 `/var/lib/xdyou-ac` 中的数据库。 |
| `AC_POLL_SECONDS` | 上游轮询间隔，默认 60 秒。温控只用后台轮询采样。 |
| `AC_MAX_STATE_AGE` | 设备上报有效期的初始值，默认 300 秒。从管理端保存自动化设置后，以 SQLite 中的 `stale_after_seconds` 为准。 |
| `AC_SESSION_SECONDS` | 管理端 Cookie 有效期，默认 8 小时。到期后用同一令牌重新登录。 |
| `AC_SECURE_COOKIE` | HTTPS 部署使用 `true`。仅本地回环 HTTP 调试可设为 `false`。 |
| `AC_TRUST_CF_HEADER` | 默认 `false`。仅在同机 Cloudflare Tunnel 直连回环时设为 `true`。 |
| `AC_AUTH_FAILURE_LIMIT` | 同一 IP 在 10 分钟内认证失败的封禁阈值，默认 8 次。 |
| `AC_MAX_REQUEST_BYTES` | 单个 HTTP 请求体上限，默认 65,536 字节，包括分块上传。 |
| `AC_MAX_INFLIGHT` | 应用层最多同时处理的 HTTP 请求数，默认 32。 |
| `WEBHOOK_URL` | 可选 HTTP 或 HTTPS 接收地址，留空时关闭。 |

数据库绑定设备与时区。换设备或时区时请为新配置使用独立数据库与数据卷。管理令牌更换并重启后，旧会话和旧 API 令牌失效。

## 访客体验与宿舍用户账户

分享 `/?demo=1` 可直接打开访客体验。遥控、四个景致、温度和用电曲线都由浏览器本地模拟。访客也可查看和编辑示例定时、温控规则及暂停设置。模拟操作不会访问设备 API，刷新页面后恢复示例。

管理员准备开放时，在加载正式服务配置的环境中，以服务用户运行 `python -m app.accounts issue`。Compose 使用 `docker compose exec ac python -m app.accounts issue`。每个站点只可签发一个全局共享开通码，签发时立即开始 30 天的共享窗口。命令只打印一次明文，请妥善保管并私下分发。窗口内多名住户可使用同一个码，晚加入者使用窗口剩余时间。SQLite 保存开通码摘要和截止时间。到期后没有重新签发或续期入口。

新住户从机身二维码取得 15 位 IMEI，勾选「使用共享开通码」，填写共享码和至少 8 个字符的自选密码即可免审批开通并登录。同一来源 IP 最多开通 5 台设备（持久化计数），全站住户设备上限为 100 台。已开通住户后续用 IMEI 和自选密码登录。同一 IMEI 已注册后无法用其他密码覆盖。

每个账户只绑定一台设备，遥控、历史、任务和保护设置存放在各自的数据库。住户设备不会写入管理端的 Webhook。住户会话最多有效到共享窗口结束。到期后住户 API 立即拒绝请求，服务移除住户的单独轮询与调度，并在已开始的请求退出后释放连接和数据库。已在到期前发往设备平台的指令无法撤回。管理员自用设备、访客演示和历史文件继续保留。公网部署使用 HTTPS、`AC_SECURE_COOKIE=true` 和单个服务进程。

备份时保留 `AC_DATABASE`，以及同目录下名为 `<数据库文件名不含扩展名>-users` 的整个目录。该目录包含设备编号、会话摘要和分设备历史，按敏感数据保管。

## 运行

以下命令从项目根目录执行。两种部署方式都使用一个工作进程。公网部署请配置 HTTPS 反向代理到 `127.0.0.1:8000`。面板资源和 API 使用根路径，请使用独立站点或子域名。

### Docker Compose

在当前 shell 导出 `AC_ENV_FILE`，指向上一步已填写的配置文件，再启动服务。

```bash
docker compose up -d --build
docker compose logs -f ac
```

数据保存在 `ac-data` 命名卷。Compose 仅向宿主机回环地址发布端口。保留卷即可在更新镜像时保留任务和历史。

### Linux systemd

1. 将项目放到 `/opt/xdyou-ac-server`，创建系统用户和同名组 `xdyou-ac`，确保该用户能读取项目和虚拟环境。
2. 在项目根目录执行 `python3 -m venv .venv` 和 `.venv/bin/pip install -r requirements.txt`。需要 Python 3.11 或更新版本。
3. 将配置安装到服务单元 `EnvironmentFile` 指定的位置，设为 `0600`，并写入 `AC_DATABASE=/var/lib/xdyou-ac/ac.db`。systemd 通过 `StateDirectory` 创建可写数据目录。 [服务单元](deploy/xdyou-ac.service)
4. 安装 `deploy/xdyou-ac.service` 到 `/etc/systemd/system/xdyou-ac.service`，运行 `sudo systemctl daemon-reload` 和 `sudo systemctl enable --now xdyou-ac`。用 `sudo journalctl -u xdyou-ac -n 50` 查看日志。

### 本地运行与测试

将填好的配置作为环境变量加载后，可执行 `.venv/bin/python -m uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000 --workers 1 --no-access-log --no-proxy-headers --limit-concurrency 96`。标准服务启动后会按配置向上游轮询设备，即使浏览器只打开访客演示。可用以下命令运行与设备隔离的模拟测试。Windows 将 `.venv/bin/python` 换成 `.venv/Scripts/python.exe`。

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
```

## 公网入口与安全运维

在公网服务器上让 cloudflared 的域名指向同一个 `http://127.0.0.1:8000`，源站仅监听回环，同时设置 `AC_TRUST_CF_HEADER=true` 与 `AC_SECURE_COOKIE=true`。启动参数必须保留 `--no-proxy-headers`，让应用能依据原始连接端地址决定是否信任单个合法的 `CF-Connecting-IP`。可信回环缺少合法访客 IP 时，应用拒绝请求，本机可直接 `GET /healthz` 检查服务。Docker 跨网络的连接可能来自桥接地址，用默认关闭配置，或让 cloudflared 与源站共享网络命名空间并从回环连接后再启用。如果同时绑定多个 HTTPS 域名，各自使用仅限本机名的 Cookie，需要分别登录。 [Cloudflare 请求头](https://developers.cloudflare.com/fundamentals/reference/http-headers/) · [Uvicorn 配置](https://uvicorn.dev/settings/)

管理员和住户的登录及开通共用认证防护。首次达到失败阈值临时封禁 30 分钟，解封后 24 小时内再次触发封禁 24 小时。控制和刷新分别按来源 IP 和设备应用突发 5 次、持续每分钟 12 次的令牌桶。其他 API 写操作为突发 12 次、持续每分钟 30 次。超限会返回 `429` 和 `Retry-After`。短时大量探测或持续超限也会触发自动封禁。应用限流与拦截日志有容量上限，封禁和升级历史保存在用户数据目录的安全数据库。管理员可在抽屉的「安全」页查看来源 IP、封禁和近期事件，按 IP 或网段添加或解除封禁。

在部署前备份现有 SQLite 和用户数据目录，使用 SQLite 在线备份或在停写后备份。systemd 新配置调整后执行 `daemon-reload`。单工作进程默认采用 `MemoryHigh=256M`、`MemoryMax=384M`、`TasksMax=64`；上线后按实际已开通宿舍数观察内存与调度负载。应用限流保护进程和设备接口，持续的大流量攻击仍需在 Cloudflare 边缘拦截。

## 定时开机与断电恢复

可建立每日、指定星期、单次任务。比如每天 `07:00` 开机、制冷 `24 °C`、低风，重试窗口 20 分钟，重试间隔 30 秒。窗口从原定触发时间计算，每次失败完成后再等待重试间隔。每次尝试最多 45 秒，实际超时也受剩余窗口约束。多条任务与手动控制按设备串行执行，编辑或删除会等待正在执行的尝试结束，并取消该任务后续的待重试记录。

服务先读取状态。若目标已经满足且设备上报时间足够新，本次直接确认。否则按照电源、模式、设温、风速、扫风、强力和辅助电热的顺序执行，只发送需要的上游指令。每条指令收到成功响应后最多回读 12 次，间隔约 300 毫秒，并验证最终目标。切换模式会按上游规则重置部分设置，所以需要把自定义温度和风速放在切模式之后。关机作为独立动作。多条命令可能部分生效，下一次重试从设备回报重新判断仍需执行的参数。

如果设备断电期间请求失败、上游只返回过期上报或设备没有变到目标状态，任务继续重试。超过窗口后记录失败。设备的秒级时间戳仅提供新鲜度判断，平台没有明确在线字段。面板会保留最后一次成功读取并标出最近查询失败，状态时间不等于设备供电时间。若设备长时间保持关机且停止上报，历史温度和电源也可能陈旧。复电后是否会自行开机取决于硬件和平台，首次部署需在授权设备上确认。

定时计划、触发、尝试和温度记录都在 SQLite。服务退出时未确认的尝试会标为中断并在窗口允许时继续。跨多个周期停机时，记录首个错过的触发，并补跑仍处于自身窗口内的最近触发。单次任务排入执行队列后取消下一次触发，仍可在本次窗口内重试。数据目前持续累计，部署时请根据使用时长安排 SQLite 备份和磁盘容量。

## 智能温控与最长运行保护

在「智能温控」新建规则，可选择室温大于等于或小于等于阈值，支持一位小数。每条规则可以单独启用，指定星期、起止时间和完整控制动作。起止都留空表示全天。`23:00` 至 `07:30` 的星期按开始当天计算，例如勾选周一会生效到周二 `07:30` 前。

默认需要连续 2 次有效且设备上报时间递增的后台轮询满足阈值。查询失败、室温为空或上报过期会中断计数。同一条缓存回报无法累加次数，手动刷新与指令回读也不参与计数。设备上报有效期需覆盖实际轮询和设备上报间隔。例如阈值 `28.5 °C`、回差 `1.0 °C` 的高温规则触发后，室温降到 `27.5 °C` 或冷却期（默认 30 分钟）结束时重新允许计数。上报已满足目标时，记录「已达目标」并跳过写请求。多条规则同时满足时，以创建较早的规则为准。规则与运行状态都持久化到 SQLite。

「暂停全部自动化」暂停定时、温控和最长运行保护。定时窗口仍按原时间经过，恢复后只执行窗口内仍可重试的任务。「只暂停温控」保留定时与最长运行保护。手动提交控制后默认静默温控 60 分钟，设置 `0` 可关闭。即使手动请求回读失败，也会静默，因为部分指令可能已生效。

最长运行保护默认关闭，默认阈值为 240 分钟。启用后按连续有效开机上报计时，到期发送关机并等待回读。超过设备上报有效期无法证实连续运行时，从下一次可信开机采样重新计时。保护确认关机后，如果有温控开机条件仍成立，服务等待这些条件解除才恢复温控。手动或定时指令仍可重新开机。温控和保护均使用已有的设备回读确认，单次温控失败受规则回差与冷却约束，保护失败会在后续有效开机采样再次尝试。

## 用电量与通知

累计用电将上游 `electricAmount` 除以 `100` 得到 `kWh`。今日以服务时区零点为界，近 24 小时是滚动窗口。增量以窗口内的有效设备上报计算，缺失时段不做估算。有效读数不足、最新读数为空或为负时显示 `—`。检测到读数回落时从最新一次回落点重新累计，因此回落当次为零，历史累计读数仍可查看。 [XDYou 抄表工具](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/tools/aircon_meter_logger.py#L17-L43)

配置 `WEBHOOK_URL` 后，服务会为定时最终失败、温控实际尝试、保护关机确认和设备持续失联异步发送 JSON。字段限于 `event`、`outcome`、`timestamp`，有执行记录时另有 `record_id`。事件分别为 `schedule_failed`、`temperature`、`runtime_protection` 和 `device_stale`。通知不携带设备数据、规则名称、上游报错、IMEI 或管理令牌。持续失联在恢复前只发一次。发送失败记录日志，通知队列不阻塞设备控制，队列内待发通知不会随重启保留。

## API

浏览器使用 `HttpOnly`、`SameSite=Strict` Cookie。管理端会话由令牌签名，住户会话在服务器保存摘要并限制到共享窗口截止。浏览器登录、退出和写 API 使用 `X-AC-Request: 1`。CLI 可用 `Authorization: Bearer <AC_ADMIN_TOKEN>`，无需浏览器标头。`/` 和静态资源可加载登录页面，设备数据与写入需认证。浏览器退出清除 Cookie，并撤销对应的住户会话。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /healthz`、`HEAD /healthz` | 回环健康检查，返回 `204`。 |
| `POST /api/login` | 用 `{"token":"…"}` 签发管理端 Cookie，成功返回 `204`。 |
| `POST /api/user-login` | 用 `{"imei":"…","password":"…"}` 登录宿舍设备。首次开通同时提供 `invite`，成功直接开通并签发 Cookie，返回 `204`。 |
| `POST /api/logout` | 清除浏览器会话。 |
| `GET /api/status` | 最近一次查询、最后成功回读、上报新鲜度与 `energy` 用电统计。 |
| `POST /api/refresh` | 即时读设备。若上游失败，响应中返回 `last_error` 和最后成功回读。 |
| `POST /api/control` | 手动控制，例如 `{"power":true,"mode":"cool","temperature":24,"speed":"low"}`。回读未确认时返回 HTTP 502。 |
| `GET /api/schedules`、`POST /api/schedules` | 列出、新增定时任务。 |
| `PUT /api/schedules/{id}`、`DELETE /api/schedules/{id}` | 更新、删除定时任务。 |
| `GET /api/automation`、`PUT /api/automation` | 获取和保存暂停开关、设备上报有效期、手动静默和保护设置。 |
| `GET /api/temperature-rules`、`POST /api/temperature-rules` | 列出、新建温控规则。 |
| `PUT /api/temperature-rules/{id}`、`DELETE /api/temperature-rules/{id}` | 更新、删除温控规则。 |
| `GET /api/runs`、`GET /api/history` | 分别查询执行与尝试日志，以及温度、开关和 `energy_kwh` 采样。`limit` 分别为 1–50（默认 20）和 1–240（默认 48）。 |
| `GET /api/admin/security` | 查看当前来源 IP、封禁与近期安全事件，仅管理员。 |
| `POST /api/admin/bans`、`DELETE /api/admin/bans/{id}` | 按 IP 或 CIDR 添加封禁，或按封禁 ID 解除，仅管理员。添加时传 `target`、`reason` 和可选的 `minutes`。 |

宿舍用户的写请求还需将 `/api/status` 返回的 `context` 作为 `X-AC-Context` 发送，避免切换登录后旧页面继续操作当前登录的设备。

`PUT /api/automation` 接收 `pause_all`、`pause_temperature`、`manual_silence_minutes`、`stale_after_seconds`、`max_runtime_enabled`、`max_runtime_minutes`。请求按完整设置替换，省略字段使用默认值。`GET` 额外返回静默截至、持续开机起点和保护状态。

任务样例如下。`clock` 为配置时区中的当地时间，`weekdays` 从周一 `0` 到周日 `6`。每天使用 `daily` 并省略 `weekdays`。单次使用 `once` 和 `at`，省略 `clock` 与 `weekdays`。窗口和间隔单位均为秒。

```json
{
  "name": "工作日早晨开机",
  "kind": "weekly",
  "clock": "07:00",
  "weekdays": [0, 1, 2, 3, 4],
  "action": {"power": true, "mode": "cool", "temperature": 24, "speed": "low"},
  "retry_window": 1200,
  "retry_interval": 30,
  "enabled": true
}
```

温控规则样例。`comparison` 可选 `gte` 或 `lte`。`weekdays` 省略或为空表示每天，`starts_at`、`ends_at` 使用当地时间。

```json
{
  "name": "工作日夜间高温制冷",
  "enabled": true,
  "comparison": "gte",
  "threshold": 28.5,
  "action": {"power": true, "mode": "cool", "temperature": 24},
  "consecutive_samples": 2,
  "hysteresis": 1.0,
  "cooldown_minutes": 30,
  "weekdays": [0, 1, 2, 3, 4],
  "starts_at": "23:00",
  "ends_at": "07:30"
}
```

## 文件

- `app/protocol.py` 对接平台、解析状态、构造设备指令。
- `app/service.py` 串行读写、回读确认与重试执行。
- `app/automation.py` 处理温控采样、回差、冷却、手动静默与最长运行保护。
- `app/webhook.py` 异步发送事件通知。
- `app/store.py` 保存调度状态、历史和执行记录。
- `app/main.py` 提供 API、鉴权、静态面板和 APScheduler 生命周期。
- `app/static/` 为中文响应式面板，无前端构建依赖。
- `tests/` 包含独立的协议、调度、API、账户及安全测试。
- `.env.example`、`Dockerfile`、`docker-compose.yml` 和 `deploy/xdyou-ac.service` 为部署交付物。

## 协议与许可证

协议适配参考 XDYou 的空调 Session 和控制器。报文、已知限制、源码行号和只读探测结果见 [上游协议分析](docs/upstream.md)。`app/protocol.py` 采用与对应上游文件相同的 [MPL-2.0](LICENSE-MPL-2.0)。
