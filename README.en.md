[简体中文](README.md) | English

# XDYou Dormitory AC Server

A self-hosted Linux service for dormitory air conditioners. It uses the Juhaolian HTTPS protocol implemented by XDYou `v1.6.8` and provides a Chinese-language web console for remote control, automation, and energy history. On desktop, the liquid-glass controls sit over a WebGL2 scene. On mobile, the console adapts to portrait screens with a bottom drawer.

- **Remote control** for temperature, operating mode, fan speed, swing, turbo, and auxiliary heat. Cooling and heating change the lighting in the scene.
- **Four 3D scenes** with Classic Bay, Living Bay, Deep-Sea Origami Sailboat, and Polar Studio, plus an immersive viewing mode.
- **Automation and energy data** with scheduled retries after power loss, room-temperature rules, maximum runtime protection, and temperature and energy history.
- **Separate dormitory accounts** with a single site-wide enrollment code valid for 30 days. Guests can open `/?demo=1` to try the console with a browser-local simulation.

## Desktop and mobile demos

All footage comes from guest mode. Readings, scheduled tasks, and control responses are simulated in the browser.

| Desktop | Mobile |
| :---: | :---: |
| <img src="docs/media/desktop-demo.gif" width="660" alt="Desktop guest demo cycling through four scenes, switching cooling and heating, and opening the data drawer"> | <img src="docs/media/mobile-demo.gif" width="180" alt="Portrait guest demo adjusting the setpoint, switching bay scenes, and opening the schedule drawer"> |
| Four scenes, cooling and heating, and the liquid-glass console | Portrait 3D air conditioner, setpoint adjustment, and schedules |

### Screenshot gallery

| Desktop | Mobile |
| :---: | :---: |
| <img src="docs/media/desktop-cooling.png" width="660" alt="Desktop cooling console in Classic Bay"> | <img src="docs/media/mobile-console.png" width="180" alt="Portrait remote control with a 3D air conditioner in Polar Studio"> |
| Classic Bay · Cooling console | Polar Studio · Portrait remote control |
| <img src="docs/media/desktop-heating.png" width="660" alt="Desktop heating console in Living Bay"> | <img src="docs/media/mobile-schedule.png" width="180" alt="Mobile schedule drawer over Living Bay"> |
| Living Bay · Heating console | Schedules · Bottom drawer |

<img src="docs/media/desktop-energy.png" width="844" alt="Desktop data drawer showing the energy trend and run log sections">

The desktop data drawer switches between temperature and energy charts and shows run logs.

## Quick configuration

Use a device you are authorized to control. Find its 15-digit IMEI on the unit label, in an authorized copy of its QR code, or in **Settings → Account → AC IMEI** in XDYou. XDYou's air conditioner integration uses the IMEI alone. The upstream platform uses it to locate the device, so treat it as a credential.

From the project root, prepare a private configuration file outside the repository. Fill in the device identifier and the newly generated admin token.

```bash
mkdir -p "$HOME/.config/xdyou-ac"
export AC_ENV_FILE="$HOME/.config/xdyou-ac/local.conf"
install -m 600 .env.example "$AC_ENV_FILE"
python3 -c 'import secrets; print(secrets.token_urlsafe(32))'
```

| Variable | Purpose and default |
| --- | --- |
| `AC_IMEI` | Required. The 15-digit identifier of the administrator's device. |
| `AC_ADMIN_TOKEN` | Required. Generate a token as shown above. It must contain 32–256 URL-safe characters and is used for console login and Bearer authentication. |
| `AC_DEVICE_LABEL` | Display name. Defaults to `宿舍空调` (Dormitory AC). |
| `AC_TIMEZONE` | Time zone for recurring schedules and console display. Defaults to `Asia/Shanghai`. The one-time schedule API takes an ISO 8601 timestamp with an offset. The console's one-time entry uses the browser time zone. |
| `AC_DATABASE` | SQLite path. Compose uses its own path under the `/data` volume. The systemd deployment uses a database under `/var/lib/xdyou-ac`. |
| `AC_POLL_SECONDS` | Upstream polling interval. Defaults to 60 seconds. Temperature rules count background poll samples. |
| `AC_MAX_STATE_AGE` | Initial report freshness limit. Defaults to 300 seconds. After automation settings are saved, the persisted `stale_after_seconds` takes precedence. |
| `AC_SESSION_SECONDS` | Admin session lifetime. Defaults to 8 hours. Log in again with the token when the session expires. |
| `AC_SECURE_COOKIE` | Use `true` for HTTPS. Set `false` only for loopback HTTP development. |
| `AC_TRUST_CF_HEADER` | Defaults to `false`. Enable only when a same-host Cloudflare Tunnel connects directly over loopback. |
| `AC_AUTH_FAILURE_LIMIT` | Authentication failures from one IP within ten minutes that trigger a ban. Defaults to eight. |
| `AC_MAX_REQUEST_BYTES` | Maximum HTTP request body size, including chunked uploads. Defaults to 65,536 bytes. |
| `AC_MAX_INFLIGHT` | Maximum concurrent HTTP requests handled by the app. Defaults to 32. |
| `WEBHOOK_URL` | Optional HTTP or HTTPS endpoint. Leave empty to disable notifications. |

A database is tied to one device and time zone. Use a separate database and data volume when either changes. Restarting with a new admin token invalidates the previous token and its signed admin sessions.

## Guest demo and dormitory accounts

Open or share `/?demo=1` for guest access. Guests can try remote control, all four scenes, the temperature and energy charts, and the sample schedules, temperature rules, and pause settings. Guest actions run locally without device API calls. Reloading restores the sample state.

When ready to enroll residents, run `python -m app.accounts issue` as the service user with the production configuration loaded. With Compose, run `docker compose exec ac python -m app.accounts issue`. A site can issue one shared code. Issuing it starts the 30-day window immediately, and the command displays the plaintext once. Store it securely and distribute it privately. Residents can reuse the same code within the window. Everyone shares the original expiry date, including residents who enroll later. SQLite stores the code digest and deadline. The code cannot be reissued or renewed after expiry.

Each resident enters the 15-digit IMEI from the unit's QR code, selects the shared-code option, and enters the code and a password of at least eight characters. Successful enrollment signs the resident in immediately without manual approval. Each source IP can enroll at most five devices in total (persisted across restarts), and the site-wide cap is 100 resident devices. Returning residents sign in with the IMEI and their password. A different password cannot overwrite an existing account for the same IMEI.

Each account controls one device, with its own database for history, schedules, and protection settings. Resident device events are excluded from the admin webhook. Resident sessions expire at the shared deadline. At expiry, the service rejects resident API requests, stops their polling and scheduling, and releases their connections and databases after in-flight requests finish. Commands already sent upstream cannot be recalled. The administrator's device, the guest demo, and history files remain available. Public deployments use HTTPS, `AC_SECURE_COOKIE=true`, and one worker.

Back up `AC_DATABASE` and the entire sibling directory named `<database-stem>-users`. That directory contains device identifiers, session digests, and per-device history. Protect it as sensitive data.

## Deployment

Run the commands from the project root. Both deployment options run one worker. For public access, configure an HTTPS reverse proxy to `127.0.0.1:8000`. The console and API use root-relative URLs, so dedicate a hostname or subdomain to the service.

### Docker Compose

Export `AC_ENV_FILE` in the current shell so it points to the configuration file you filled in, then start the service.

```bash
docker compose up -d --build
docker compose logs -f ac
```

Compose publishes the port on the host's loopback interface. The `ac-data` named volume stores schedules and history across image updates.

### Linux systemd

1. Place the project in `/opt/xdyou-ac-server`. Create the `xdyou-ac` system user and group and give the user read access to the project and virtual environment.
2. From the project root, run `python3 -m venv .venv` and `.venv/bin/pip install -r requirements.txt`. Python 3.11 or later is required.
3. Install the configuration at the path specified by `EnvironmentFile` in the unit, with mode `0600`. Set `AC_DATABASE=/var/lib/xdyou-ac/ac.db`. systemd creates the writable data directory through `StateDirectory`. [Service unit](deploy/xdyou-ac.service)
4. Install `deploy/xdyou-ac.service` as `/etc/systemd/system/xdyou-ac.service`, run `sudo systemctl daemon-reload`, then run `sudo systemctl enable --now xdyou-ac`. View logs with `sudo journalctl -u xdyou-ac -n 50`.

### Local execution and tests

Load the completed configuration into the environment, then run `.venv/bin/python -m uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8000 --workers 1 --no-access-log --no-proxy-headers --limit-concurrency 96`. The standard server polls the configured upstream device even if the browser only opens guest mode. Run the isolated tests below to exercise the service using mocks. On Windows, substitute `.venv/Scripts/python.exe` for `.venv/bin/python`.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
```

## Public access and security

For a same-host Cloudflare Tunnel, route the public hostname to `http://127.0.0.1:8000`, keep the origin bound to loopback, and set `AC_TRUST_CF_HEADER=true` and `AC_SECURE_COOKIE=true`. Keep Uvicorn's `--no-proxy-headers` flag so the application can use the original peer address to decide whether to trust a single valid `CF-Connecting-IP` value. Requests from a trusted loopback peer without a valid visitor IP are rejected. A local process can still use `GET /healthz`. If cloudflared connects over a Docker bridge, keep header trust disabled or put the tunnel and origin in the same network namespace and have cloudflared connect to loopback. If you use several HTTPS hostnames, sign in separately on each because session cookies are host-only. [Cloudflare request headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/) · [Uvicorn settings](https://uvicorn.dev/settings/)

Admin sign-in, resident sign-in, and enrollment share authentication protections. The first threshold breach triggers a 30-minute IP ban. A repeat within 24 hours after the ban ends triggers a 24-hour ban. Control and refresh have separate token buckets per source IP and per device, each with a burst of five and a refill rate of 12 per minute. Other API writes allow a burst of 12 and a refill rate of 30 per minute. Rate-limit responses include HTTP `429` and `Retry-After`. Heavy probing or sustained rate-limit violations can also trigger automatic bans. In-memory limiter state and event logs are bounded. Bans and escalation history persist in the security database under the user data directory. The admin-only Security drawer shows the current source IP, bans, and recent events. Administrators can add bans by IP or CIDR and remove them.

Back up the main SQLite database and user data directory before deployment. Use SQLite online backups or stop writes first. Run `daemon-reload` after changing the systemd unit. The shipped single-worker unit sets `MemoryHigh=256M`, `MemoryMax=384M`, and `TasksMax=64`. Monitor memory and scheduler load as enrolled devices increase. Use Cloudflare's edge protections for sustained high-volume attacks.

## Schedules and recovery after power loss

Create daily, selected-weekday, or one-time schedules. For example, set the unit to start at 07:00 in cooling mode at 24 °C with low fan speed, a 20-minute retry window, and 30 seconds between attempts. The window begins at the scheduled time. The retry delay starts after each failed attempt. An attempt can run for up to 45 seconds, bounded by the time left in the window. Scheduled and manual commands run serially per device. Editing or deleting a schedule waits for an active attempt to finish and cancels subsequent queued retries for that schedule.

The service reads the device state first and confirms immediately when a fresh report already matches the requested state. Otherwise it sends only the necessary commands, beginning with power and mode, then setpoint, fan speed, swing, turbo, and auxiliary heat. After each accepted command, it reads back up to 12 times at roughly 300 ms intervals, then verifies the final target. Mode changes reset certain settings upstream, so the service sets a custom setpoint and fan speed after changing modes. Power-off is a standalone action. If a multi-step action only partially succeeds, the next retry uses the device report to determine which settings still need changing.

Retries continue when power loss prevents requests, the upstream platform returns stale state, or the unit has yet to reach the target. The service records a failure when the window closes. The upstream device timestamp indicates report freshness, and the platform provides no explicit online flag. The console retains the last successful reading and flags the latest query failure. A report timestamp cannot establish when power was restored. The unit may stop reporting while off, which can leave the recorded temperature and power state stale. Verify how your authorized unit behaves when power returns before relying on automatic restart.

SQLite persists schedule definitions, triggers, attempts, and temperature samples. On restart, unconfirmed attempts are marked interrupted and can resume within their retry windows. If downtime spans several recurrences, the service records the first missed trigger and catches up on the most recent trigger if its retry window is still open. A one-time schedule clears its next trigger when queued and can still retry within that trigger's window. History accumulates over time, so plan for ongoing SQLite backups and storage.

## Smart temperature control and maximum runtime

In the Smart Temperature drawer, create a rule for room temperature at or above, or at or below, a threshold with one decimal place. Each rule can be enabled independently and can specify weekdays, a time range, and a full control action. Leave both times empty to apply all day. Overnight ranges belong to their starting weekday. For example, a Monday rule from 23:00 to 07:30 applies until just before 07:30 on Tuesday.

By default, a rule needs two consecutive matching background polls with valid readings and strictly increasing device timestamps. A failed poll, missing room temperature, or a stale device report resets the count. Cached copies, manual refreshes, and command read-backs do not count. Set the freshness limit to cover the upstream reporting and polling intervals. For a high-temperature threshold of 28.5 °C with 1.0 °C hysteresis, counting can resume once the temperature drops to 27.5 °C or the cooldown expires (30 minutes by default). When the device already matches the action, the service records that the target was reached and skips the write. If several rules match, the oldest one wins. Rules and their runtime state are saved in SQLite.

**Pause all automation** suspends schedules, temperature rules, and maximum runtime protection. Schedule windows continue to elapse, and only work still within its window can resume. **Pause temperature control** leaves schedules and runtime protection active. A submitted manual command suppresses temperature rules for 60 minutes by default, even if confirmation fails, because it may have partially applied. Set the duration to `0` to disable that suppression.

Maximum runtime protection starts disabled and defaults to 240 minutes. When enabled, it measures continuous operation using valid power-on reports, sends a power-off command at the limit, and waits for confirmation. If a freshness gap breaks continuity, timing starts over at the next reliable power-on sample. After protection confirms shutdown, temperature rules that would turn the unit on must clear before temperature control resumes. A manual or scheduled command can still turn it back on. Temperature rules and runtime protection use the usual command confirmation. A failed rule remains subject to hysteresis and cooldown, while failed runtime protection is retried on later valid power-on samples.

## Energy usage and notifications

The cumulative meter converts upstream `electricAmount` to kWh by dividing by 100. Today's usage starts at midnight in the service time zone. The 24-hour figure uses a rolling window. Deltas use valid device reports inside the relevant window, with gaps left unestimated. The console shows `—` when valid readings are insufficient or the latest value is missing or negative. A meter decrease starts a new baseline, making that sample's increment zero while retaining earlier cumulative readings. [XDYou meter logger](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/tools/aircon_meter_logger.py#L17-L43)

Set `WEBHOOK_URL` to send asynchronous JSON when a schedule exhausts its retries (`schedule_failed`), a temperature rule attempts control (`temperature`), runtime protection confirms shutdown (`runtime_protection`), or communication remains stale (`device_stale`). Payloads contain `event`, `outcome`, `timestamp`, and `record_id` when there is a corresponding run. They omit device data, rule names, upstream errors, IMEIs, and admin tokens. A prolonged outage emits one stale notification until recovery. Notification failures are logged. The queue runs independently of device control, and pending notifications are discarded at restart.

## API

Browser sessions use `HttpOnly`, `SameSite=Strict` cookies. Admin sessions are signed with the admin token. Resident sessions have server-side digests and expire at the shared deadline. Browser login, logout, and API writes use `X-AC-Request: 1`. CLI clients can use `Authorization: Bearer <AC_ADMIN_TOKEN>` without the browser header. The login page and static assets are public. Device data and writes require authentication. Browser logout clears the cookies and revokes the corresponding resident session.

| Method and path | Purpose |
| --- | --- |
| `GET /healthz`, `HEAD /healthz` | Loopback health check, returning `204`. |
| `POST /api/login` | Submit `{"token":"…"}` to issue an admin cookie. Returns `204` on success. |
| `POST /api/user-login` | Submit `{"imei":"…","password":"…"}` to sign in. Include `invite` to enroll a new device and receive the cookie immediately. Returns `204` on success. |
| `POST /api/logout` | End the browser session. |
| `GET /api/status` | Latest query, last successful device report, freshness, and `energy` totals. |
| `POST /api/refresh` | Read the device now. On upstream failure, the response includes `last_error` and the last successful reading. |
| `POST /api/control` | Set the device, for example with `{"power":true,"mode":"cool","temperature":24,"speed":"low"}`. Returns `502` if the result cannot be confirmed. |
| `GET /api/schedules`, `POST /api/schedules` | List or create schedules. |
| `PUT /api/schedules/{id}`, `DELETE /api/schedules/{id}` | Update or delete a schedule. |
| `GET /api/automation`, `PUT /api/automation` | Read or save the pause flags, report freshness, manual suppression, and protection settings. |
| `GET /api/temperature-rules`, `POST /api/temperature-rules` | List or create temperature rules. |
| `PUT /api/temperature-rules/{id}`, `DELETE /api/temperature-rules/{id}` | Update or delete a temperature rule. |
| `GET /api/runs`, `GET /api/history` | Read run and attempt logs or temperature, power, and `energy_kwh` samples, respectively. The `limit` ranges are 1–50 (default 20) and 1–240 (default 48). |
| `GET /api/admin/security` | Show the current source IP, bans, and recent security events. Admin only. |
| `POST /api/admin/bans`, `DELETE /api/admin/bans/{id}` | Add a ban by IP or CIDR, or remove a ban by ID. Creation takes `target`, `reason`, and optional `minutes`. Admin only. |

Resident write requests also send the `context` returned by `/api/status` as `X-AC-Context`. This prevents an old page from controlling a different device after a change of account.

`PUT /api/automation` takes `pause_all`, `pause_temperature`, `manual_silence_minutes`, `stale_after_seconds`, `max_runtime_enabled`, and `max_runtime_minutes` as a full replacement. Omitted fields take their defaults. `GET` also reports the suppression deadline, the start of continuous operation, and the protection state.

The schedule's `clock` is local to the configured time zone. `weekdays` uses Monday `0` through Sunday `6`. For `daily`, omit `weekdays`. For `once`, use `at` and omit `clock` and `weekdays`. Retry windows and intervals are in seconds.

```json
{
  "name": "Weekday morning cooling",
  "kind": "weekly",
  "clock": "07:00",
  "weekdays": [0, 1, 2, 3, 4],
  "action": {"power": true, "mode": "cool", "temperature": 24, "speed": "low"},
  "retry_window": 1200,
  "retry_interval": 30,
  "enabled": true
}
```

Temperature rules accept `gte` or `lte` for `comparison`. Omit `weekdays` or use an empty list for every day. `starts_at` and `ends_at` use local wall-clock time.

```json
{
  "name": "Weeknight cooling above 28.5 C",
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

## Project layout

- `app/protocol.py` communicates with the upstream platform, parses responses, and builds device commands.
- `app/service.py` serializes device access and handles confirmation and retries.
- `app/automation.py` implements temperature rules, hysteresis, cooldown, manual suppression, and maximum runtime protection.
- `app/webhook.py` sends event notifications asynchronously.
- `app/store.py` persists schedules, readings, and run records.
- `app/main.py` serves the API and console and manages authentication and APScheduler.
- `app/static/` contains the responsive Chinese-language console and needs no frontend build step.
- `tests/` contains isolated tests for the protocol, schedules, API, accounts, and security.
- `.env.example`, `Dockerfile`, `docker-compose.yml`, and `deploy/xdyou-ac.service` support configuration and deployment.

## Upstream protocol and license

The protocol adapter follows XDYou's air conditioner session and controller. The [upstream protocol notes](docs/upstream.md) cover request and response formats, known constraints, source locations, and results from read-only probes. The adapter in `app/protocol.py` uses the same [Mozilla Public License 2.0](LICENSE-MPL-2.0) as the corresponding upstream files.
