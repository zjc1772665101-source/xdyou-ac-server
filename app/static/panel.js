import { createAirconStage } from "/assets/stage3d.js";
import { createTrendChart } from "/assets/charts.js";
import { createDemo } from "/assets/demo.js";

const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";

const LABELS = {
  power: "电源",
  temperature: "温度",
  mode: "模式",
  speed: "风速",
  swing: "扫风",
  strong: "强力",
  heating: "辅热",
  cool: "制冷",
  heat: "制热",
  fan: "送风",
  dry: "除湿",
  auto: "自动",
  silent: "静音",
  low: "低风",
  medium: "中风",
  high: "高风",
  pending: "等待重试",
  running: "执行中",
  success: "已确认",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
  skipped: "已达目标",
};

const MODES = ["auto", "cool", "heat", "dry", "fan"];
const SPEEDS = ["auto", "silent", "low", "medium", "high"];
const DAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const DAY_SHORT = ["一", "二", "三", "四", "五", "六", "日"];
const ACTION_FIELDS = ["power", "temperature", "mode", "speed", "swing", "strong", "heating"];

const MIN_TEMP = 18;
const MAX_TEMP = 32;
const DIAL_CX = 140;
const DIAL_CY = 140;
const DIAL_R = 108;
const DIAL_START_DEG = 140;
const DIAL_SWEEP_DEG = 260;
const SCENE_CYCLE = ["classic", "bay", "ocean", "studio"];
const SCENE_KEY = "xdyou-ac-scene";
const SCENE_CYCLE_MS = 180000;
const SCENE_HINT_KEY = "xdyou-ac-scene-hint-seen";
const demo = new URLSearchParams(location.search).get("demo") === "1" ? createDemo() : null;

function nextScene(current) {
  const index = SCENE_CYCLE.indexOf(current);
  return SCENE_CYCLE[(index + 1) % SCENE_CYCLE.length];
}

function pickOpeningScene() {
  try {
    const stored = localStorage.getItem(SCENE_KEY);
    return SCENE_CYCLE.includes(stored) ? stored : SCENE_CYCLE[0];
  } catch {
    return SCENE_CYCLE[0];
  }
}

// Application state
let zone = "Asia/Shanghai";
let signedIn = false;
let loading = false;
let currentStatus = null;
let currentAutomation = null;
let currentTasks = [];
let currentRules = [];
let recentHistory = [];
let settingsDirty = false;
let activeDrawer = null; // null | "schedule" | "automation" | "insights"
let zenMode = false;
let scenePreset = pickOpeningScene();
let sceneHintShown = false;
let sceneHintTimer;
let sceneCycleTimer;
let deviceContext;
let editTaskId = null;
let editRuleId = null;

// Dial & debounced control state
let dialTemp = 24;
let dialTimer = null;
let syncInFlight = false;
let syncConfirmTimer = null;
let countdownTimer = null;

// Initialize 3D Stage & Trend Chart
const stage = createAirconStage($("stage-canvas"), scenePreset);
const trendChart = createTrendChart($("trend-chart"), $("chart-empty"));

// ==================== Utility Helpers (Zero inline style mutations) ====================
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function localTime(value) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(value));
}

function shortTime(value) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function relativeMinutes(iso) {
  if (!iso) return null;
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return "刚刚上报";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins} 分钟前`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hrs} 小时 ${rem} 分前` : `${hrs} 小时前`;
}

function energyLabel(value) {
  if (value == null) return "--";
  const num = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(value);
  return `${num} kWh`;
}

function toast(message, kind = "info") {
  const layer = $("toast-layer");
  const item = el("div", undefined, `toast${kind === "error" ? " is-error" : kind === "ok" ? " is-ok" : ""}`);
  item.append(el("span", undefined, "toast-dot"), el("span", message));
  layer.append(item);
  while (layer.children.length > 3) {
    layer.firstElementChild.remove();
  }
  window.setTimeout(() => {
    item.classList.add("is-leaving");
    window.setTimeout(() => item.remove(), 220);
  }, kind === "error" ? 4200 : 2800);
}

function setSyncState(state, text) {
  const box = $("sync-status");
  box.dataset.state = state;
  $("sync-text").textContent = text;
  if (syncConfirmTimer) {
    clearTimeout(syncConfirmTimer);
    syncConfirmTimer = null;
  }
  if (state === "confirmed") {
    syncConfirmTimer = window.setTimeout(() => {
      if (box.dataset.state === "confirmed") {
        box.dataset.state = "idle";
        $("sync-text").textContent = "已与设备同步";
      }
    }, 3200);
  }
}

async function api(path, method = "GET", body) {
  if (demo) return demo(path, method, body);
  const options = { method, headers: { "X-AC-Request": "1" } };
  if (deviceContext) options.headers["X-AC-Context"] = deviceContext;
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, options);
  if (res.status === 204) return null;
  const result = await res.json();
  if (!res.ok) {
    if ((res.status === 401 || res.status === 409) && path !== "/login" && path !== "/user-login") {
      if (signedIn) location.reload();
      setSignedIn(false);
    }
    const detail = result.detail;
    const msg = Array.isArray(detail)
      ? detail.map((item) => item.message).join(" · ")
      : detail || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return result;
}

// ==================== Theme Management ====================
function applyTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  document.body.dataset.theme = next;
  try {
    localStorage.setItem("xdyou-ac-theme", next);
  } catch {
    // Ignore private-mode storage errors
  }
  stage.update({ theme: next });
  trendChart.setAppearance({ theme: next });
}

function initTheme() {
  let saved = "dark";
  try {
    const stored = localStorage.getItem("xdyou-ac-theme");
    if (stored === "light" || stored === "dark") saved = stored;
  } catch {
    // Keep dark default
  }
  applyTheme(saved);
}

// ==================== View & Drawer Orchestration ====================
const SCENE_LABELS = {
  classic: "经典海湾",
  bay: "活态海湾",
  ocean: "深海折纸帆船",
  studio: "极境空间",
};

function setScenePreset(next) {
  scenePreset = SCENE_CYCLE.includes(next) ? next : SCENE_CYCLE[0];
  document.body.dataset.scene = scenePreset;
  const btn = $("scene-toggle");
  if (btn) {
    btn.setAttribute("aria-pressed", String(scenePreset !== "bay"));
    const next = nextScene(scenePreset);
    btn.dataset.nextScene = next;
    const target = SCENE_LABELS[next];
    btn.title = `切换景致：${target}`;
    btn.setAttribute("aria-label", `当前景致：${SCENE_LABELS[scenePreset]}，切换至${target}`);
  }
  stage.update({ scenePreset });
  try { localStorage.setItem(SCENE_KEY, scenePreset); } catch { /* Storage is optional. */ }
}

function restartSceneCycle() {
  window.clearTimeout(sceneCycleTimer);
  if (document.hidden) return;
  sceneCycleTimer = window.setTimeout(() => {
    setScenePreset(nextScene(scenePreset));
    restartSceneCycle();
  }, SCENE_CYCLE_MS);
}

function hideSceneHint() {
  window.clearTimeout(sceneHintTimer);
  $("scene-hint").hidden = true;
  $("scene-toggle").removeAttribute("aria-describedby");
}

function showSceneHintOnce() {
  if (sceneHintShown) return;
  sceneHintShown = true;
  try {
    if (localStorage.getItem(SCENE_HINT_KEY)) return;
    localStorage.setItem(SCENE_HINT_KEY, "1");
  } catch {
    // Storage can be unavailable. The in-page guard still prevents repeats.
  }
  $("scene-hint").hidden = false;
  $("scene-toggle").setAttribute("aria-describedby", "scene-hint-copy");
  sceneHintTimer = window.setTimeout(hideSceneHint, 10000);
}

function setZenMode(enabled) {
  zenMode = Boolean(enabled);
  document.body.dataset.zen = zenMode ? "on" : "off";
  const btn = $("zen-toggle");
  if (btn) {
    btn.setAttribute("aria-pressed", String(zenMode));
    btn.title = zenMode ? "退出沉浸观景（恢复控制面板）" : "沉浸观景（隐藏控制面板）";
  }
  if (zenMode && activeDrawer) {
    closeDrawer();
  }
  stage.update({ zenMode });
}

function setSignedIn(authenticated) {
  signedIn = authenticated;
  document.body.dataset.view = authenticated ? "dashboard" : "login";
  $("login-view").hidden = authenticated;
  $("dashboard").hidden = !authenticated;
  $("security-tab").hidden = !authenticated || demo !== null || deviceContext !== "admin";
  if (authenticated) showSceneHintOnce();
  if (!authenticated && zenMode) {
    setZenMode(false);
  }
  stage.update({ signedIn: authenticated, drawerOpen: Boolean(activeDrawer), zenMode });
  if (!authenticated) {
    hideSceneHint();
    closeDrawer();
    closeModals();
    $("login-token").focus();
  }
}

function openDrawer(panel) {
  if (panel === "security" && $("security-tab").hidden) return;
  if (zenMode) setZenMode(false);
  activeDrawer = panel;
  document.body.dataset.drawer = "open";
  $("drawer").hidden = false;
  $("drawer-backdrop").hidden = false;
  stage.update({ drawerOpen: true });

  document.querySelectorAll(".drawer-tab").forEach((btn) => {
    btn.setAttribute("aria-selected", String(btn.dataset.panel === panel));
  });
  document.querySelectorAll(".dock-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.dock === panel);
  });

  $("panel-schedule").hidden = panel !== "schedule";
  $("panel-automation").hidden = panel !== "automation";
  $("panel-insights").hidden = panel !== "insights";
  $("panel-security").hidden = panel !== "security";

  if (panel === "insights") {
    requestAnimationFrame(() => trendChart.resize());
  }
  if (panel === "security") refreshSecurity();
}

const SECURITY_EVENT_LABELS = {
  blocked: "封禁拦截", auth_failure: "认证失败", probe: "路径探测或未授权请求",
  rate_limit: "频率限制", auto_ban: "自动封禁", manual_ban: "手动封禁", unban: "解除封禁",
};

async function refreshSecurity() {
  if ($("security-tab").hidden) return;
  const notice = $("security-result");
  try {
    const data = await api("/admin/security");
    if ($("security-tab").hidden) return;
    $("security-current-ip").textContent = data.current_ip;
    const bans = data.bans.map((row) => {
      const card = el("article", null, "item-card");
      const header = el("div", null, "security-ban-head");
      const remove = el("button", "解除", "btn-ghost btn-sm");
      remove.type = "button";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await api(`/admin/bans/${row.id}`, "DELETE");
          card.remove();
          notice.textContent = "已解除封禁";
          await refreshSecurity();
        } catch (err) {
          notice.textContent = err.message;
          remove.disabled = false;
        }
      });
      header.append(el("strong", row.target), remove);
      const expiry = row.expires_at === null ? "永久" : `到期 ${localTime(row.expires_at * 1000)}`;
      card.append(header, el("p", `${row.source === "auto" ? "自动" : "手动"} · ${expiry} · 拦截 ${row.hit_count} 次`, "pane-sub"),
        el("p", row.reason, "security-detail"));
      return card;
    });
    const events = data.events.map((row) => {
      const card = el("article", null, "item-card");
      card.append(el("strong", SECURITY_EVENT_LABELS[row.kind] || row.kind),
        el("p", `${row.ip} · ${localTime(row.happened_at * 1000)}`, "pane-sub security-detail"), el("p", row.detail, "security-detail"));
      return card;
    });
    $("security-bans").replaceChildren(...(bans.length ? bans : [el("p", "暂无生效封禁", "pane-sub")]));
    $("security-events").replaceChildren(...(events.length ? events : [el("p", "暂无安全事件", "pane-sub")]));
  } catch (err) {
    notice.textContent = err.message;
  }
}

function closeDrawer() {
  activeDrawer = null;
  document.body.dataset.drawer = "closed";
  $("drawer").hidden = true;
  $("drawer-backdrop").hidden = true;
  stage.update({ drawerOpen: false });
  document.querySelectorAll(".dock-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.dock === "control");
  });
}

function closeModals() {
  $("task-modal").hidden = true;
  $("rule-modal").hidden = true;
}

// ==================== Museum-Grade SVG Thermostat Dial ====================
function polar(deg, r = DIAL_R) {
  const rad = (deg * Math.PI) / 180;
  return {
    x: DIAL_CX + r * Math.cos(rad),
    y: DIAL_CY + r * Math.sin(rad),
  };
}

function arcPath(startDeg, endDeg, r = DIAL_R) {
  const sweep = endDeg - startDeg;
  if (Math.abs(sweep) < 0.2) return "";
  const s = polar(startDeg, r);
  const e = polar(endDeg, r);
  const large = Math.abs(sweep) > 180 ? 1 : 0;
  const dir = sweep >= 0 ? 1 : 0;
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${large} ${dir} ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

function tempToDeg(temp) {
  const ratio = (Math.max(MIN_TEMP, Math.min(MAX_TEMP, temp)) - MIN_TEMP) / (MAX_TEMP - MIN_TEMP);
  return DIAL_START_DEG + ratio * DIAL_SWEEP_DEG;
}

function initDialTicks() {
  const group = $("dial-ticks");
  group.replaceChildren();
  const steps = (MAX_TEMP - MIN_TEMP) * 2; // 0.5°C precision marks
  for (let i = 0; i <= steps; i++) {
    const temp = MIN_TEMP + i * 0.5;
    const deg = tempToDeg(temp);
    const isMajor = i % 2 === 0;
    const p1 = polar(deg, DIAL_R - (isMajor ? 18 : 14));
    const p2 = polar(deg, DIAL_R - 8);
    const line = svgEl("line", {
      x1: p1.x.toFixed(2),
      y1: p1.y.toFixed(2),
      x2: p2.x.toFixed(2),
      y2: p2.y.toFixed(2),
      "stroke-width": isMajor ? "2" : "1.2",
      "data-temp": temp,
    });
    if (isMajor) line.classList.add("is-major");
    group.append(line);
  }
  $("dial-track").setAttribute("d", arcPath(DIAL_START_DEG, DIAL_START_DEG + DIAL_SWEEP_DEG));
}

function renderDial(targetTemp, indoorTemp) {
  const clamped = Math.max(MIN_TEMP, Math.min(MAX_TEMP, Math.round(targetTemp)));
  const tDeg = tempToDeg(clamped);

  $("dial-active").setAttribute("d", arcPath(DIAL_START_DEG, tDeg));
  const knobPos = polar(tDeg);
  $("dial-knob").setAttribute("transform", `translate(${knobPos.x.toFixed(2)} ${knobPos.y.toFixed(2)})`);

  // Precision tick lighting
  $("dial-ticks").querySelectorAll("line").forEach((line) => {
    const val = Number(line.getAttribute("data-temp"));
    line.classList.toggle("is-lit", val <= clamped + 0.05);
  });

  // Indoor temperature marker + thermal delta bridge arc
  const marker = $("dial-indoor-marker");
  const bridge = $("dial-bridge");
  if (indoorTemp != null && !Number.isNaN(Number(indoorTemp))) {
    const iDeg = tempToDeg(Number(indoorTemp));
    const iPos = polar(iDeg);
    marker.removeAttribute("hidden");
    marker.setAttribute("transform", `translate(${iPos.x.toFixed(2)} ${iPos.y.toFixed(2)})`);
    const lo = Math.min(iDeg, tDeg);
    const hi = Math.max(iDeg, tDeg);
    bridge.setAttribute("d", hi - lo > 1.5 ? arcPath(lo, hi) : "");
  } else {
    marker.setAttribute("hidden", "");
    bridge.setAttribute("d", "");
  }

  const numEl = $("target-temp");
  if (numEl.textContent !== String(clamped)) {
    numEl.textContent = String(clamped);
    numEl.classList.remove("is-pop");
    void numEl.offsetWidth;
    numEl.classList.add("is-pop");
    window.setTimeout(() => numEl.classList.remove("is-pop"), 190);
  }

  $("thermo-dial").setAttribute("aria-valuenow", String(clamped));
  $("temp-down").disabled = clamped <= MIN_TEMP;
  $("temp-up").disabled = clamped >= MAX_TEMP;
}

function pointerEventToTemp(event) {
  const svg = $("thermo-dial");
  const rect = svg.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let deg = (Math.atan2(event.clientY - cy, event.clientX - cx) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  // Normalize relative to DIAL_START_DEG (140°) across 260° clockwise arc
  let rel = deg - DIAL_START_DEG;
  if (rel < -40) rel += 360;
  const clampedRel = Math.max(0, Math.min(DIAL_SWEEP_DEG, rel));
  const raw = MIN_TEMP + (clampedRel / DIAL_SWEEP_DEG) * (MAX_TEMP - MIN_TEMP);
  return Math.max(MIN_TEMP, Math.min(MAX_TEMP, Math.round(raw)));
}

function previewAndQueueTemp(nextTemp) {
  const clamped = Math.max(MIN_TEMP, Math.min(MAX_TEMP, Math.round(nextTemp)));
  dialTemp = clamped;
  const indoor = currentStatus?.state?.indoor_temperature ?? null;
  renderDial(dialTemp, indoor);
  stage.update({ temperature: dialTemp });
  setSyncState("pending", `松手后同步 ${dialTemp}°C…`);

  if (dialTimer) clearTimeout(dialTimer);
  dialTimer = window.setTimeout(() => {
    dialTimer = null;
    sendControl({ temperature: dialTemp }, `已设定目标温度 ${dialTemp}°C`);
  }, 620);
}

function setupDialInteraction() {
  const svg = $("thermo-dial");
  let dragging = false;

  svg.addEventListener("pointerdown", (e) => {
    dragging = true;
    svg.classList.add("is-dragging");
    svg.setPointerCapture?.(e.pointerId);
    previewAndQueueTemp(pointerEventToTemp(e));
  });

  svg.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const t = pointerEventToTemp(e);
    if (t !== dialTemp) previewAndQueueTemp(t);
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    svg.classList.remove("is-dragging");
  };
  svg.addEventListener("pointerup", endDrag);
  svg.addEventListener("pointercancel", endDrag);

  svg.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp" || e.key === "ArrowRight") {
      e.preventDefault();
      previewAndQueueTemp(dialTemp + 1);
    } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
      e.preventDefault();
      previewAndQueueTemp(dialTemp - 1);
    }
  });

  $("temp-down").addEventListener("click", () => previewAndQueueTemp(dialTemp - 1));
  $("temp-up").addEventListener("click", () => previewAndQueueTemp(dialTemp + 1));
}

// ==================== Control Command Dispatch ====================
async function sendControl(action, successMessage) {
  if (syncInFlight) return;
  syncInFlight = true;
  $("power-btn").classList.add("is-busy");
  setSyncState("syncing", demo ? "正在更新模拟状态…" : "正在等待设备回读…");
  try {
    const result = await api("/control", "POST", action);
    renderStatus(result);
    setSyncState("confirmed", demo ? "模拟状态已更新" : "设备已确认回读");
    toast(demo ? "模拟状态已更新" : successMessage || "设备已回读目标状态", "ok");
    if (demo) {
      renderHistory(await api("/history"));
      return;
    }
    const [hist, auto] = await Promise.all([api("/history"), api("/automation")]);
    renderHistory(hist);
    renderAutomation(auto);
  } catch (err) {
    setSyncState("error", err.message);
    toast(err.message, "error");
    if (currentStatus) renderStatus(currentStatus);
  } finally {
    syncInFlight = false;
    $("power-btn").classList.remove("is-busy");
  }
}

// ==================== Rendering Status & HUD ====================
function renderStatus(data) {
  currentStatus = data;
  const state = data.state;

  if (data.label) $("device-label").textContent = data.label;
  if (data.entitlement_expires_at) {
    $("device-label").title = `共享服务截止 ${new Intl.DateTimeFormat("zh-CN", {
      dateStyle: "medium", timeStyle: "short", timeZone: data.timezone,
    }).format(data.entitlement_expires_at * 1000)}`;
  }
  if (data.timezone) zone = data.timezone;
  $("schedule-zone").textContent = demo ? "本地示例，可编辑和试用定时设置" : `按 ${zone} 触发，断电时窗口内自动重试`;
  $("rule-zone").textContent = demo ? "本地示例，可编辑和试用温控规则" : `按 ${zone} 实时评估室内采样`;

  const freshKey = data.last_error ? "error" : (data.freshness || "unknown");
  document.body.dataset.freshness = freshKey;

  const rel = relativeMinutes(data.device_report_at);
  $("freshness-text").textContent = {
    recent: rel ? `在线 · ${rel}` : "设备在线",
    stale: rel ? `上报已陈旧 · ${rel}` : "上报已陈旧",
    unknown: "等待设备上报",
    error: "最近查询异常",
  }[freshKey] || "等待设备上报";

  $("device-check").textContent = data.last_error
    ? `${shortTime(data.last_check_at)} · ${data.last_error}`
    : `查询于 ${shortTime(data.last_check_at)}`;

  // Energy metrics (desktop & mobile)
  const eCur = energyLabel(data.energy?.current_kwh);
  const eToday = energyLabel(data.energy?.today_kwh);
  const e24 = energyLabel(data.energy?.last_24h_kwh);
  $("energy-current").textContent = eCur;
  $("energy-today").textContent = eToday;
  $("energy-rolling").textContent = e24;
  $("m-energy-current").textContent = eCur;
  $("m-energy-today").textContent = eToday;
  $("m-energy-rolling").textContent = e24;

  const powerOn = Boolean(state?.power);
  const mode = state?.mode || "cool";
  const speed = state?.speed || "auto";
  const target = state?.temperature ?? 24;
  const indoor = state?.indoor_temperature ?? null;

  document.body.dataset.power = powerOn ? "on" : "off";
  document.body.dataset.mode = powerOn ? mode : "off";
  document.body.dataset.speed = speed;
  document.body.dataset.strong = state?.strong ? "on" : "off";

  $("indoor-value").textContent = indoor != null ? Number(indoor).toFixed(1) : "--";

  // Thermal delta copy
  if (!state) {
    $("thermal-delta").textContent = "等待设备状态同步";
  } else if (!powerOn) {
    $("thermal-delta").textContent = `当前待机 · 上次设定 ${target}°C`;
  } else if (indoor == null) {
    $("thermal-delta").textContent = `${LABELS[mode]}运行中 · 目标 ${target}°C`;
  } else {
    const diff = target - indoor;
    if (Math.abs(diff) <= 0.6) {
      $("thermal-delta").textContent = `已接近目标温度 · 舒适恒温中`;
    } else if (diff > 0) {
      $("thermal-delta").textContent = `目标高出 ${diff.toFixed(1)}°C · 持续升温中`;
    } else {
      $("thermal-delta").textContent = `目标低于 ${Math.abs(diff).toFixed(1)}°C · 持续降温中`;
    }
  }

  // Power button state
  $("power-btn").setAttribute("aria-pressed", String(powerOn));
  $("power-label").textContent = powerOn ? "运行中" : "已关机";

  // Dial & Mode label
  $("dial-mode-name").textContent = powerOn ? `${LABELS[mode]}模式` : "待机状态";
  if (!dialTimer) {
    dialTemp = target;
    renderDial(target, indoor);
  }

  // Mode segmented pill
  const mIdx = Math.max(0, MODES.indexOf(mode));
  const modeSeg = $("mode-segmented");
  modeSeg.dataset.activeIndex = String(mIdx);
  modeSeg.querySelectorAll(".seg-opt").forEach((btn) => {
    btn.setAttribute("aria-checked", String(btn.dataset.modeOpt === mode));
  });
  $("mode-summary").textContent = LABELS[mode] || mode;

  // Speed segmented pill
  const sIdx = Math.max(0, SPEEDS.indexOf(speed));
  const speedSeg = $("speed-segmented");
  speedSeg.dataset.activeIndex = String(sIdx);
  speedSeg.querySelectorAll(".seg-opt").forEach((btn) => {
    btn.setAttribute("aria-checked", String(btn.dataset.speedOpt === speed));
  });
  $("speed-summary").textContent = state?.strong ? "自动（强力）" : (LABELS[speed] || speed);

  // Feature toggles
  $("toggle-swing").setAttribute("aria-pressed", String(Boolean(state?.swing)));
  $("toggle-strong").setAttribute("aria-pressed", String(Boolean(state?.strong)));
  $("toggle-heating").setAttribute("aria-pressed", String(Boolean(state?.heating)));

  // Sync 3D digital twin stage & chart accent
  stage.update({
    power: powerOn,
    mode,
    speed,
    temperature: target,
    indoor,
    swing: Boolean(state?.swing),
    strong: Boolean(state?.strong),
    heating: Boolean(state?.heating),
    freshness: data.freshness || "unknown",
  });
  trendChart.setAppearance({ mode: powerOn ? mode : "off" });
}

// ==================== Action Helpers ====================
function actionLabel(action) {
  return Object.entries(action || {})
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => {
      if (key === "power") return value ? "开机" : "关机";
      if (key === "temperature") return `${value}°C`;
      if (typeof value === "boolean") return `${LABELS[key]}${value ? "开" : "关"}`;
      return LABELS[value] || value;
    })
    .join(" · ");
}

function readActionFromForm(form) {
  const action = {};
  for (const field of ACTION_FIELDS) {
    const raw = form.elements[field].value;
    if (!raw) continue;
    if (raw === "true" || raw === "false") action[field] = raw === "true";
    else action[field] = field === "temperature" ? Number(raw) : raw;
  }
  if (!Object.keys(action).length) throw new Error("请至少选择一个控制项");
  return action;
}

function fillActionToForm(form, action = {}) {
  const details = form.querySelector("details");
  if (details) details.open = false;
  for (const field of ACTION_FIELDS) {
    const val = action[field];
    form.elements[field].value = val == null ? "" : String(val);
    if (["swing", "strong", "heating"].includes(field) && val != null && details) {
      details.open = true;
    }
  }
  syncPowerOffGuard(form);
}

function syncPowerOffGuard(form) {
  const isOff = form.elements.power.value === "false";
  for (const field of ACTION_FIELDS) {
    if (field === "power") continue;
    if (isOff) form.elements[field].value = "";
    form.elements[field].disabled = isOff;
  }
}

function emptyArtwork(title, subtitle) {
  const box = el("div", undefined, "empty-art");
  const icon = svgEl("svg", { viewBox: "0 0 64 64", fill: "none", "aria-hidden": "true" });
  icon.append(
    svgEl("rect", { x: "10", y: "18", width: "44", height: "20", rx: "7", stroke: "currentColor", "stroke-width": "2" }),
    svgEl("path", { d: "M18 38h28", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round" }),
    svgEl("path", { d: "M22 45c1.5 2.4 1.5 4.4 0 6.8M32 45c1.5 2.4 1.5 4.4 0 6.8M42 45c1.5 2.4 1.5 4.4 0 6.8", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", opacity: "0.55" }),
    svgEl("circle", { cx: "45", cy: "28", r: "2", fill: "currentColor" })
  );
  box.append(icon, el("strong", title), el("p", subtitle));
  return box;
}

function makeConfirmDeleteBtn(onConfirm) {
  const btn = el("button", "删除", "mini-btn is-danger");
  btn.type = "button";
  let armTimer = null;
  btn.addEventListener("click", async () => {
    if (!btn.classList.contains("is-confirming")) {
      btn.classList.add("is-confirming");
      btn.textContent = "确认删除";
      armTimer = window.setTimeout(() => {
        btn.classList.remove("is-confirming");
        btn.textContent = "删除";
      }, 3600);
      return;
    }
    if (armTimer) clearTimeout(armTimer);
    btn.disabled = true;
    try {
      await onConfirm();
    } catch (err) {
      toast(err.message, "error");
      btn.disabled = false;
      btn.classList.remove("is-confirming");
      btn.textContent = "删除";
    }
  });
  return btn;
}

// ==================== Schedules ====================
function browserDatetimeLocal(iso) {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

function toggleScheduleTiming() {
  const form = $("task-editor");
  const kind = form.elements.kind.value;
  $("clock-field").hidden = kind === "once";
  form.elements.clock.disabled = kind === "once";
  $("once-field").hidden = kind !== "once";
  form.elements.at.disabled = kind !== "once";
  form.elements.at.required = kind === "once";
  $("week-field").hidden = kind !== "weekly";
}

function openTaskModal(task = null) {
  const form = $("task-editor");
  form.reset();
  editTaskId = task?.id ?? null;
  $("task-error").textContent = "";
  $("task-modal-title").textContent = task ? "编辑定时任务" : "新建定时任务";

  for (let i = 0; i < 7; i++) $(`day-${i}`).checked = false;

  if (task) {
    form.elements.name.value = task.name || "";
    form.elements.kind.value = task.kind || "daily";
    form.elements.clock.value = task.clock || "06:30";
    form.elements.at.value = task.at ? browserDatetimeLocal(task.at) : "";
    form.elements.window.value = Number((task.retry_window / 60).toFixed(2));
    form.elements.interval.value = task.retry_interval;
    form.elements.enabled.checked = Boolean(task.enabled);
    for (const d of task.weekdays || []) {
      const box = $(`day-${d}`);
      if (box) box.checked = true;
    }
  }
  fillActionToForm(form, task?.action);
  toggleScheduleTiming();
  $("task-modal").hidden = false;
  form.elements.name.focus();
}

function applyTaskPreset(key) {
  const form = $("task-editor");
  const presets = {
    "morning-heat": {
      name: "工作日早晨制热",
      kind: "weekly",
      clock: "06:30",
      weekdays: [0, 1, 2, 3, 4],
      window: 20,
      interval: 30,
      action: { power: true, mode: "heat", temperature: 24, speed: "auto" },
    },
    "morning-cool": {
      name: "工作日早晨制冷",
      kind: "weekly",
      clock: "06:30",
      weekdays: [0, 1, 2, 3, 4],
      window: 20,
      interval: 30,
      action: { power: true, mode: "cool", temperature: 26, speed: "auto" },
    },
    "night-off": {
      name: "每晚睡前关机",
      kind: "daily",
      clock: "23:30",
      weekdays: [],
      window: 15,
      interval: 30,
      action: { power: false },
    },
  };
  const p = presets[key];
  if (!p) return;
  form.elements.name.value = p.name;
  form.elements.kind.value = p.kind;
  form.elements.clock.value = p.clock;
  form.elements.window.value = p.window;
  form.elements.interval.value = p.interval;
  form.elements.enabled.checked = true;
  for (let i = 0; i < 7; i++) $(`day-${i}`).checked = p.weekdays.includes(i);
  fillActionToForm(form, p.action);
  toggleScheduleTiming();
  toast(`已预填「${p.name}」，可微调时间后保存`);
}

function readTaskPayload() {
  const form = $("task-editor");
  const f = form.elements;
  const kind = f.kind.value;
  return {
    name: f.name.value.trim(),
    kind,
    enabled: f.enabled.checked,
    clock: kind === "once" ? null : f.clock.value,
    at: kind === "once" ? new Date(f.at.value).toISOString() : null,
    weekdays: kind === "weekly" ? DAYS.flatMap((_, idx) => ($(`day-${idx}`).checked ? [idx] : [])) : [],
    action: readActionFromForm(form),
    retry_window: Math.round(Number(f.window.value) * 60),
    retry_interval: Number(f.interval.value),
  };
}

function renderTasks(tasks) {
  currentTasks = tasks;
  const enabledCount = tasks.filter((t) => t.enabled).length;
  const badge = $("dock-schedule-count");
  badge.textContent = String(enabledCount);
  badge.hidden = enabledCount === 0;

  if (!tasks.length) {
    $("tasks-list").replaceChildren(emptyArtwork("暂无定时计划", "点击右上角新建，可使用宿舍早起开机或睡前关机模板"));
    return;
  }

  const cards = tasks.map((task) => {
    const card = el("article", undefined, `item-card${task.enabled ? "" : " is-disabled"}`);
    const top = el("div", undefined, "item-top");
    const left = el("div");

    const timeMain = task.kind === "once" ? shortTime(task.at) : (task.clock || "00:00").slice(0, 5);
    left.append(
      el("p", timeMain, "schedule-time"),
      el("p", task.name, "item-title"),
      el("p", actionLabel(task.action), "item-action-line")
    );

    const toggle = el("input", undefined, "ios-switch");
    toggle.type = "checkbox";
    toggle.checked = Boolean(task.enabled);
    toggle.setAttribute("aria-label", `切换定时任务「${task.name}」启用状态`);
    toggle.addEventListener("change", async () => {
      toggle.disabled = true;
      try {
        const payload = {
          name: task.name,
          kind: task.kind,
          clock: task.clock,
          weekdays: task.weekdays,
          at: task.at,
          action: task.action,
          retry_window: task.retry_window,
          retry_interval: task.retry_interval,
          enabled: toggle.checked,
        };
        await api(`/schedules/${task.id}`, "PUT", payload);
        toast(`定时「${task.name}」已${toggle.checked ? "启用" : "停用"}`, "ok");
        renderTasks(await api("/schedules"));
      } catch (err) {
        toggle.checked = !toggle.checked;
        toast(err.message, "error");
      } finally {
        toggle.disabled = false;
      }
    });

    top.append(left, toggle);
    card.append(top);

    // Visual 7-day repeat dots for recurring tasks
    if (task.kind !== "once") {
      const dots = el("div", undefined, "week-dots");
      DAY_SHORT.forEach((lbl, idx) => {
        const active = task.kind === "daily" || (task.weekdays || []).includes(idx);
        dots.append(el("span", lbl, `week-dot${active ? " is-on" : ""}`));
      });
      card.append(dots);
    }

    const winMin = Math.round((task.retry_window / 60) * 10) / 10;
    const metaText = `${task.next_at ? `下次 ${shortTime(task.next_at)}` : "无后续触发"} · 重试 ${winMin} 分钟（每 ${task.retry_interval} 秒）`;

    const footer = el("div", undefined, "item-footer");
    footer.append(el("span", metaText, "item-meta"));

    const acts = el("div", undefined, "item-actions");
    const editBtn = el("button", "编辑", "mini-btn");
    editBtn.type = "button";
    editBtn.addEventListener("click", () => openTaskModal(task));

    const delBtn = makeConfirmDeleteBtn(async () => {
      await api(`/schedules/${task.id}`, "DELETE");
      toast(`已删除定时「${task.name}」`, "ok");
      renderTasks(await api("/schedules"));
    });

    acts.append(editBtn, delBtn);
    footer.append(acts);
    card.append(footer);
    return card;
  });

  $("tasks-list").replaceChildren(...cards);
}

// ==================== Temperature Rules & Automation ====================
function openRuleModal(rule = null) {
  const form = $("rule-editor");
  form.reset();
  editRuleId = rule?.id ?? null;
  $("rule-error").textContent = "";
  $("rule-modal-title").textContent = rule ? "编辑温控规则" : "新建温控规则";

  for (let i = 0; i < 7; i++) $(`rule-day-${i}`).checked = false;

  if (rule) {
    for (const key of [
      "name", "comparison", "threshold", "consecutive_samples",
      "hysteresis", "cooldown_minutes", "starts_at", "ends_at",
    ]) {
      form.elements[key].value = rule[key] ?? "";
    }
    form.elements.enabled.checked = Boolean(rule.enabled);
    for (const d of rule.weekdays || []) {
      const box = $(`rule-day-${d}`);
      if (box) box.checked = true;
    }
  }
  fillActionToForm(form, rule?.action);
  $("rule-modal").hidden = false;
  form.elements.name.focus();
}

function applyRulePreset(key) {
  const form = $("rule-editor");
  const presets = {
    "cold-heat": {
      name: "低温自动制热",
      comparison: "lte",
      threshold: 16.0,
      consecutive_samples: 2,
      hysteresis: 1.5,
      cooldown_minutes: 30,
      starts_at: "22:00",
      ends_at: "08:00",
      action: { power: true, mode: "heat", temperature: 24, speed: "auto" },
    },
    "hot-cool": {
      name: "高温自动制冷",
      comparison: "gte",
      threshold: 28.5,
      consecutive_samples: 2,
      hysteresis: 1.0,
      cooldown_minutes: 30,
      starts_at: "",
      ends_at: "",
      action: { power: true, mode: "cool", temperature: 26, speed: "auto" },
    },
    "comfort-off": {
      name: "舒适温度自动关机",
      comparison: "lte",
      threshold: 23.0,
      consecutive_samples: 3,
      hysteresis: 1.0,
      cooldown_minutes: 45,
      starts_at: "",
      ends_at: "",
      action: { power: false },
    },
  };
  const p = presets[key];
  if (!p) return;
  form.elements.name.value = p.name;
  form.elements.comparison.value = p.comparison;
  form.elements.threshold.value = p.threshold;
  form.elements.consecutive_samples.value = p.consecutive_samples;
  form.elements.hysteresis.value = p.hysteresis;
  form.elements.cooldown_minutes.value = p.cooldown_minutes;
  form.elements.starts_at.value = p.starts_at;
  form.elements.ends_at.value = p.ends_at;
  form.elements.enabled.checked = true;
  for (let i = 0; i < 7; i++) $(`rule-day-${i}`).checked = false;
  fillActionToForm(form, p.action);
  toast(`已预填「${p.name}」，可按需微调参数`);
}

function readRulePayload() {
  const form = $("rule-editor");
  const f = form.elements;
  return {
    name: f.name.value.trim(),
    enabled: f.enabled.checked,
    comparison: f.comparison.value,
    threshold: Number(f.threshold.value),
    consecutive_samples: Number(f.consecutive_samples.value),
    hysteresis: Number(f.hysteresis.value),
    cooldown_minutes: Number(f.cooldown_minutes.value),
    starts_at: f.starts_at.value || null,
    ends_at: f.ends_at.value || null,
    weekdays: DAYS.flatMap((_, idx) => ($(`rule-day-${idx}`).checked ? [idx] : [])),
    action: readActionFromForm(form),
  };
}

function renderRules(rules) {
  currentRules = rules;
  if (!rules.length) {
    $("rules-list").replaceChildren(emptyArtwork("暂无智能温控规则", "新建温控规则后，系统将在连续采样确认后自动调节空调"));
    return;
  }

  const cards = rules.map((rule) => {
    const card = el("article", undefined, `item-card${rule.enabled ? "" : " is-disabled"}`);
    const top = el("div", undefined, "item-top");
    const left = el("div");

    const op = rule.comparison === "gte" ? "≥" : "≤";
    const summary = `当室温 ${op} ${rule.threshold}°C 且连续 ${rule.consecutive_samples} 次确认 → ${actionLabel(rule.action)}`;
    left.append(
      el("p", rule.name, "item-title"),
      el("p", summary, "item-action-line")
    );

    const toggle = el("input", undefined, "ios-switch");
    toggle.type = "checkbox";
    toggle.checked = Boolean(rule.enabled);
    toggle.setAttribute("aria-label", `切换温控规则「${rule.name}」启用状态`);
    toggle.addEventListener("change", async () => {
      toggle.disabled = true;
      try {
        const payload = {
          name: rule.name,
          enabled: toggle.checked,
          comparison: rule.comparison,
          threshold: rule.threshold,
          consecutive_samples: rule.consecutive_samples,
          hysteresis: rule.hysteresis,
          cooldown_minutes: rule.cooldown_minutes,
          weekdays: rule.weekdays,
          starts_at: rule.starts_at,
          ends_at: rule.ends_at,
          action: rule.action,
        };
        await api(`/temperature-rules/${rule.id}`, "PUT", payload);
        toast(`规则「${rule.name}」已${toggle.checked ? "启用" : "停用"}`, "ok");
        renderRules(await api("/temperature-rules"));
      } catch (err) {
        toggle.checked = !toggle.checked;
        toast(err.message, "error");
      } finally {
        toggle.disabled = false;
      }
    });

    top.append(left, toggle);
    card.append(top);

    const weekText = rule.weekdays.length ? rule.weekdays.map((i) => DAYS[i]).join("、") : "每天";
    const windowText = rule.starts_at ? `${rule.starts_at.slice(0, 5)} 至 ${rule.ends_at.slice(0, 5)}` : "全天";
    const progress = !rule.enabled
      ? "已停用"
      : rule.latched
        ? "已触发 · 等待回差或冷却"
        : `采样进度 ${rule.samples}/${rule.consecutive_samples}`;

    card.append(
      el("p", `${weekText} ${windowText} · 回差 ${rule.hysteresis}°C · 冷却 ${rule.cooldown_minutes} 分钟`, "item-meta")
    );

    const footer = el("div", undefined, "item-footer");
    footer.append(el("span", progress, "item-meta"));

    const acts = el("div", undefined, "item-actions");
    const editBtn = el("button", "编辑", "mini-btn");
    editBtn.type = "button";
    editBtn.addEventListener("click", () => openRuleModal(rule));

    const delBtn = makeConfirmDeleteBtn(async () => {
      await api(`/temperature-rules/${rule.id}`, "DELETE");
      toast(`已删除规则「${rule.name}」`, "ok");
      renderRules(await api("/temperature-rules"));
    });

    acts.append(editBtn, delBtn);
    footer.append(acts);
    card.append(footer);
    return card;
  });

  $("rules-list").replaceChildren(...cards);
}

function updateAutomationBannerText() {
  const data = currentAutomation;
  if (!data) return;
  const paused = Boolean(data.pause_all || data.pause_temperature);
  $("auto-banner").classList.toggle("is-paused", paused);
  $("dock-auto-dot").hidden = !paused;

  $("auto-status-title").textContent = data.pause_all
    ? "全部自动化已暂停"
    : data.pause_temperature
      ? "仅智能温控已暂停"
      : demo ? "访客演示的温控与定时" : "智能温控与定时正常运行";

  const details = [];
  if (data.silent_until) {
    const remMs = new Date(data.silent_until).getTime() - Date.now();
    if (remMs > 0) {
      const remMin = Math.max(1, Math.ceil(remMs / 60000));
      details.push(`手动静默剩余 ${remMin} 分钟（至 ${shortTime(data.silent_until)}）`);
    }
  }
  if (data.continuous_on_since) {
    details.push(`连续开机自 ${shortTime(data.continuous_on_since)}`);
  }
  if (data.protection_hold) {
    details.push("已触发最长运行保护关机");
  }
  $("auto-status-detail").textContent = details.length ? details.join(" · ")
    : demo ? "规则和计划仅在当前页面保留，刷新页面后恢复示例"
    : "所有自动化策略处于待命监测状态";
}

function renderAutomation(data) {
  currentAutomation = data;
  const form = $("automation-settings");
  if (!settingsDirty) {
    for (const key of ["pause_all", "pause_temperature", "max_runtime_enabled"]) {
      form.elements[key].checked = Boolean(data[key]);
    }
    for (const key of ["manual_silence_minutes", "stale_after_seconds", "max_runtime_minutes"]) {
      form.elements[key].value = data[key];
    }
  }
  $("quick-pause-temp").setAttribute("aria-pressed", String(Boolean(data.pause_temperature)));
  $("quick-pause-all").setAttribute("aria-pressed", String(Boolean(data.pause_all)));
  updateAutomationBannerText();
}

async function quickToggleAutomationFlag(flag) {
  if (!currentAutomation) return;
  const next = {
    pause_all: currentAutomation.pause_all,
    pause_temperature: currentAutomation.pause_temperature,
    max_runtime_enabled: currentAutomation.max_runtime_enabled,
    manual_silence_minutes: currentAutomation.manual_silence_minutes,
    stale_after_seconds: currentAutomation.stale_after_seconds,
    max_runtime_minutes: currentAutomation.max_runtime_minutes,
    [flag]: !currentAutomation[flag],
  };
  try {
    const updated = await api("/automation", "PUT", next);
    settingsDirty = false;
    renderAutomation(updated);
    toast(
      flag === "pause_all"
        ? (updated.pause_all ? "已暂停全部自动化" : "已恢复全部自动化")
        : (updated.pause_temperature ? "已暂停智能温控" : "已恢复智能温控"),
      "ok"
    );
  } catch (err) {
    toast(err.message, "error");
  }
}

// ==================== Runs & History ====================
function renderRuns(runs) {
  if (!runs.length) {
    $("runs-list").replaceChildren(emptyArtwork("暂无执行记录", "定时任务或智能温控触发后将在此展示完整执行与重试轨迹"));
    return;
  }

  const expanded = new Set([...$("runs-list").querySelectorAll("details[open]")].map((d) => d.dataset.run));
  const items = runs.map((run) => {
    const key = run.key ?? String(run.id);
    const det = el("details", undefined, "run-item");
    det.dataset.run = key;
    det.dataset.status = run.status;
    det.open = expanded.has(key);

    const src = { schedule: "定时", temperature: "温控", runtime_protection: "保护" }[run.source] || "任务";
    const summary = el("summary", undefined, "run-summary");
    const main = el("div", undefined, "run-main");
    const titleWrap = el("div", undefined, "run-title-wrap");
    titleWrap.append(
      el("p", `${src} · ${run.name}`, "run-title"),
      el("p", shortTime(run.scheduled_at), "run-time")
    );
    main.append(el("span", undefined, "run-dot"), titleWrap);
    summary.append(main, el("span", LABELS[run.status] || run.status, "run-status-lbl"));
    det.append(summary);

    const body = el("div", undefined, "run-detail");
    let cond = null;
    if (run.source === "temperature" && run.details) {
      const op = run.details.comparison === "gte" ? "≥" : "≤";
      cond = `触发室温 ${run.details.temperature}°C（条件 ${op} ${run.details.threshold}°C）`;
    } else if (run.source === "runtime_protection" && run.details) {
      cond = `连续运行满 ${run.details.max_runtime_minutes} 分钟触发保护`;
    }
    const metaParts = [
      cond,
      actionLabel(run.action),
      run.reason,
      run.next_attempt ? `下次重试 ${localTime(run.next_attempt)}` : null,
    ].filter(Boolean);
    body.append(el("p", metaParts.join(" · ")));

    if (run.attempts && run.attempts.length) {
      const ol = el("ol", undefined, "attempt-list");
      for (const att of run.attempts) {
        ol.append(el("li", [localTime(att.started_at), LABELS[att.status] || att.status, att.reason].filter(Boolean).join(" · ")));
      }
      body.append(ol);
    }

    det.append(body);
    return det;
  });

  $("runs-list").replaceChildren(...items);
}

function renderHistory(history) {
  recentHistory = history || [];
  $("history-note").textContent = recentHistory.length
    ? `共 ${recentHistory.length} 条采样 · 悬浮或滑动曲线查看精确读数`
    : "等待设备首次上报采样";

  trendChart.setData(recentHistory, {
    zone,
    theme: document.body.dataset.theme,
    mode: document.body.dataset.mode,
  });

  if (!recentHistory.length) {
    $("readings-list").replaceChildren(emptyArtwork("暂无设备采样", "设备轮询上报后将在此列出近期温度与电表记录"));
    return;
  }

  const rows = recentHistory.slice(0, 14).map((row) => {
    const line = el("div", undefined, "reading-row");
    const vals = row.error
      ? row.error
      : [
          row.state?.power ? `开机 ${row.state.temperature}°C` : "关机",
          row.state?.indoor_temperature != null ? `室温 ${row.state.indoor_temperature}°C` : null,
          row.energy_kwh != null ? energyLabel(row.energy_kwh) : null,
        ].filter(Boolean).join(" · ");
    line.append(el("span", shortTime(row.observed_at), "reading-time"), el("span", vals, "reading-vals"));
    return line;
  });
  $("readings-list").replaceChildren(...rows);
}

// ==================== Data Loader ====================
async function loadAll() {
  if (loading) return;
  loading = true;
  try {
    const status = await api("/status");
    deviceContext = status.context;
    renderStatus(status);
    setSignedIn(true);
    const [tasks, runs, history, rules, automation] = await Promise.all([
      api("/schedules"),
      api("/runs"),
      api("/history"),
      api("/temperature-rules"),
      api("/automation"),
    ]);
    renderTasks(tasks);
    renderRuns(runs);
    renderHistory(history);
    renderRules(rules);
    renderAutomation(automation);
  } finally {
    loading = false;
  }
}

// ==================== Bootstrap & Event Wiring ====================
function initTemplates() {
  for (const form of [$("task-editor"), $("rule-editor")]) {
    form.querySelector(".action-fields").append($("action-fields-tpl").content.cloneNode(true));
    form.elements.power.addEventListener("change", () => syncPowerOffGuard(form));
  }

  for (const [containerId, prefix] of [["days", "day"], ["rule-days", "rule-day"]]) {
    const host = $(containerId);
    DAYS.forEach((day, idx) => {
      const lbl = el("label", undefined, "day-pill");
      const inp = el("input");
      inp.type = "checkbox";
      inp.id = `${prefix}-${idx}`;
      lbl.append(inp, el("span", day));
      host.append(lbl);
    });
  }
}

function wireEvents() {
  // Login & token visibility
  $("toggle-token").addEventListener("click", (e) => {
    const btn = e.currentTarget;
    const input = $("login-token");
    const next = input.type === "password";
    input.type = next ? "text" : "password";
    btn.setAttribute("aria-pressed", String(next));
    btn.setAttribute("aria-label", next ? "隐藏管理令牌" : "显示管理令牌");
  });

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = $("login-submit");
    const card = $("login-card");
    const errEl = $("login-error");
    errEl.textContent = "";
    submitBtn.disabled = true;
    try {
      await api("/login", "POST", { token: $("login-token").value });
      $("login-form").reset();
      await loadAll();
      toast("已接入宿舍空调控制台", "ok");
    } catch (err) {
      errEl.textContent = err.message;
      card.classList.remove("is-shake");
      void card.offsetWidth;
      card.classList.add("is-shake");
    } finally {
      submitBtn.disabled = false;
    }
  });

  $("show-user-login").addEventListener("click", () => {
    $("show-user-login").hidden = true;
    $("login-form").hidden = true;
    $("user-form").hidden = false;
    $("user-imei").focus();
  });
  $("show-admin-login").addEventListener("click", () => {
    $("user-form").reset();
    $("user-receipt").hidden = true;
    $("user-error").textContent = "";
    $("use-device-invite").dispatchEvent(new Event("change"));
    $("user-form").hidden = true;
    $("show-user-login").hidden = false;
    $("login-form").hidden = false;
    $("login-token").focus();
  });
  $("use-device-invite").addEventListener("change", (event) => {
    const enabled = event.currentTarget.checked;
    $("device-invite-field").hidden = !enabled;
    $("device-invite").required = enabled;
    $("user-submit").textContent = enabled ? "开通并登录我的空调" : "登录我的空调";
    $("user-activate-existing").hidden = true;
  });
  $("user-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = $("user-submit");
    const activate = $("user-activate-existing");
    const error = $("user-error");
    const receipt = $("user-receipt");
    submit.disabled = true;
    activate.disabled = true;
    error.textContent = "";
    receipt.hidden = true;
    const details = { imei: $("user-imei").value.trim(), password: $("user-password").value };
    if ($("use-device-invite").checked) {
      details.invite = $("device-invite").value.trim();
      details.enroll = true;
      if (details.password.length < 8) {
        error.textContent = "首次开通请自选至少 8 个字符的密码";
        submit.disabled = false;
        activate.disabled = false;
        return;
      }
    }
    try {
      const result = await api("/user-login", "POST", details);
      if (result?.receipt) {
        receipt.textContent = `申请编号 ${result.receipt}。请交给管理员核验设备归属，批准后用原密码登录。`;
        receipt.hidden = false;
        $("device-invite").value = "";
        return;
      }
      location.replace("/");
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
      activate.disabled = false;
    }
  });

  // Top bar actions
  $("logout").addEventListener("click", async (e) => {
    if (demo) {
      location.replace("/");
      return;
    }
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api("/logout", "POST");
      location.replace("/");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
    }
  });

  $("refresh").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.classList.add("is-spinning");
    try {
      const res = await api("/refresh", "POST");
      renderStatus(res);
      renderHistory(await api("/history"));
      const message = demo ? "已刷新模拟状态" : res.last_error ? "设备查询失败，保留最近一次状态" : "已刷新实时状态";
      toast(message, res.last_error ? "error" : "ok");
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.classList.remove("is-spinning");
    }
  });

  $("scene-toggle").addEventListener("click", () => {
    hideSceneHint();
    setScenePreset(nextScene(scenePreset));
    restartSceneCycle();
    toast(`已切换至${SCENE_LABELS[scenePreset]}`);
  });
  $("dismiss-scene-hint").addEventListener("click", () => {
    hideSceneHint();
    $("scene-toggle").focus();
  });

  $("zen-toggle").addEventListener("click", () => {
    setZenMode(!zenMode);
    toast(zenMode ? "已进入沉浸观景模式，按 ESC 或再次点击返回" : "已恢复温控面板");
  });

  $("theme-toggle").addEventListener("click", () => {
    const next = document.body.dataset.theme === "light" ? "dark" : "light";
    applyTheme(next);
    toast(next === "light" ? "已切换清晨陶瓷浅色主题" : "已切换深空曜石暗色主题");
  });


  // Core Thermostat Controls
  $("power-btn").addEventListener("click", () => {
    const nextOn = !Boolean(currentStatus?.state?.power);
    sendControl({ power: nextOn }, nextOn ? "空调已开机" : "空调已关机");
  });

  $("mode-segmented").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-mode-opt]");
    if (!btn) return;
    const mode = btn.dataset.modeOpt;
    const payload = currentStatus?.state?.power ? { mode } : { power: true, mode };
    sendControl(payload, `已切换至${LABELS[mode]}模式`);
  });

  $("speed-segmented").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-speed-opt]");
    if (!btn) return;
    const speed = btn.dataset.speedOpt;
    const payload = currentStatus?.state?.power ? { speed } : { power: true, speed };
    sendControl(payload, `风速已调整为${LABELS[speed]}`);
  });

  $("toggle-swing").addEventListener("click", () => {
    const next = !Boolean(currentStatus?.state?.swing);
    const payload = currentStatus?.state?.power ? { swing: next } : { power: true, swing: next };
    sendControl(payload, `上下扫风已${next ? "开启" : "关闭"}`);
  });

  $("toggle-strong").addEventListener("click", () => {
    const next = !Boolean(currentStatus?.state?.strong);
    const payload = currentStatus?.state?.power ? { strong: next } : { power: true, strong: next };
    sendControl(payload, `强力模式已${next ? "开启（自动风速）" : "关闭"}`);
  });

  $("toggle-heating").addEventListener("click", () => {
    const next = !Boolean(currentStatus?.state?.heating);
    const payload = currentStatus?.state?.power ? { heating: next } : { power: true, heating: next };
    sendControl(payload, `辅助电热已${next ? "开启" : "关闭"}`);
  });

  // Floating Dock & Drawer Tabs
  $("dock").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-dock]");
    if (!btn) return;
    const target = btn.dataset.dock;
    if (target === "control") {
      closeDrawer();
    } else if (activeDrawer === target) {
      closeDrawer();
    } else {
      openDrawer(target);
    }
  });

  document.querySelector(".drawer-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-panel]");
    if (!btn) return;
    openDrawer(btn.dataset.panel);
  });

  $("drawer-close").addEventListener("click", closeDrawer);
  $("drawer-backdrop").addEventListener("click", closeDrawer);
  $("refresh-security").addEventListener("click", refreshSecurity);
  $("ban-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if ($("security-tab").hidden) return;
    const form = event.currentTarget;
    const submit = form.querySelector("button[type=submit]");
    const minutes = $("ban-minutes").value;
    submit.disabled = true;
    try {
      await api("/admin/bans", "POST", {
        target: $("ban-target").value.trim(), reason: $("ban-reason").value.trim(),
        minutes: minutes ? Number(minutes) : null,
      });
      form.reset();
      $("security-result").textContent = "已添加封禁";
      await refreshSecurity();
    } catch (err) {
      $("security-result").textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });

  // Chart Mode Switcher
  $("chart-mode-seg").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-chart-mode]");
    if (!btn) return;
    const mode = btn.dataset.chartMode;
    $("chart-mode-seg").dataset.activeIndex = btn.dataset.idx;
    $("chart-mode-seg").querySelectorAll(".seg-opt").forEach((b) => {
      b.setAttribute("aria-checked", String(b === btn));
    });
    trendChart.setViewMode(mode);
  });

  // Schedule Modal & Form
  $("new-task").addEventListener("click", () => openTaskModal());
  $("close-task-modal").addEventListener("click", () => { $("task-modal").hidden = true; });
  $("cancel-task").addEventListener("click", () => { $("task-modal").hidden = true; });
  $("task-modal").addEventListener("click", (e) => {
    if (e.target === $("task-modal")) $("task-modal").hidden = true;
  });
  $("task-editor").elements.kind.addEventListener("change", toggleScheduleTiming);

  document.querySelectorAll("[data-task-preset]").forEach((btn) => {
    btn.addEventListener("click", () => applyTaskPreset(btn.dataset.taskPreset));
  });

  $("task-editor").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("task-error");
    errEl.textContent = "";
    const submit = e.submitter;
    if (submit) submit.disabled = true;
    try {
      const payload = readTaskPayload();
      await api(editTaskId ? `/schedules/${editTaskId}` : "/schedules", editTaskId ? "PUT" : "POST", payload);
      $("task-modal").hidden = true;
      toast(editTaskId ? "定时任务已更新" : "定时任务已创建", "ok");
      renderTasks(await api("/schedules"));
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  // Temperature Rule Modal & Form
  $("new-rule").addEventListener("click", () => openRuleModal());
  $("close-rule-modal").addEventListener("click", () => { $("rule-modal").hidden = true; });
  $("cancel-rule").addEventListener("click", () => { $("rule-modal").hidden = true; });
  $("rule-modal").addEventListener("click", (e) => {
    if (e.target === $("rule-modal")) $("rule-modal").hidden = true;
  });

  document.querySelectorAll("[data-rule-preset]").forEach((btn) => {
    btn.addEventListener("click", () => applyRulePreset(btn.dataset.rulePreset));
  });

  $("rule-editor").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("rule-error");
    errEl.textContent = "";
    const submit = e.submitter;
    if (submit) submit.disabled = true;
    try {
      const payload = readRulePayload();
      await api(editRuleId ? `/temperature-rules/${editRuleId}` : "/temperature-rules", editRuleId ? "PUT" : "POST", payload);
      $("rule-modal").hidden = true;
      toast(editRuleId ? "温控规则已更新" : "温控规则已创建", "ok");
      renderRules(await api("/temperature-rules"));
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  // Automation Quick Switches & Form
  $("quick-pause-temp").addEventListener("click", () => quickToggleAutomationFlag("pause_temperature"));
  $("quick-pause-all").addEventListener("click", () => quickToggleAutomationFlag("pause_all"));

  $("automation-settings").addEventListener("input", () => {
    settingsDirty = true;
    $("automation-result").textContent = "";
  });

  $("automation-settings").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const out = $("automation-result");
    out.textContent = "";
    out.classList.remove("is-error");
    const submit = e.submitter;
    if (submit) submit.disabled = true;
    try {
      const values = {};
      for (const key of ["pause_all", "pause_temperature", "max_runtime_enabled"]) {
        values[key] = form.elements[key].checked;
      }
      for (const key of ["manual_silence_minutes", "stale_after_seconds", "max_runtime_minutes"]) {
        values[key] = Number(form.elements[key].value);
      }
      const saved = await api("/automation", "PUT", values);
      settingsDirty = false;
      renderAutomation(saved);
      out.textContent = "保护设置已保存";
      toast("自动化保护参数已更新", "ok");
    } catch (err) {
      out.classList.add("is-error");
      out.textContent = err.message;
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  // Global ESC key closes modals first, then drawer, then zen mode
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!$("task-modal").hidden) $("task-modal").hidden = true;
    else if (!$("rule-modal").hidden) $("rule-modal").hidden = true;
    else if (activeDrawer) closeDrawer();
    else if (zenMode) setZenMode(false);
  });

  window.addEventListener("resize", () => {
    if (signedIn && activeDrawer === "insights") trendChart.resize();
  });
}

// ==================== App Startup ====================
initTheme();
setScenePreset(scenePreset);
restartSceneCycle();
document.addEventListener("visibilitychange", restartSceneCycle);
if (demo) {
  $("logout").textContent = "退出体验";
}
initDialTicks();
initTemplates();
setupDialInteraction();
wireEvents();

// Periodic background poll (15s) & silent countdown updater (30s)
window.setInterval(() => {
  if (signedIn && !document.hidden) loadAll().catch(() => {});
}, 15000);

countdownTimer = window.setInterval(() => {
  if (signedIn && !document.hidden && currentAutomation) updateAutomationBannerText();
}, 30000);

loadAll().catch((err) => {
  if (!signedIn) {
    setSignedIn(false);
    if (err.message !== "请先登录管理端") {
      $("login-error").textContent = err.message;
    }
  } else {
    toast(err.message, "error");
  }
});
