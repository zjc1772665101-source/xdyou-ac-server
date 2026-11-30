const ZONE = "Asia/Shanghai";
const DEMO_LABEL = "访客演示 · 模拟空调";
const SHANGHAI_OFFSET = 8 * 3600000;

function nextSchedule(schedule) {
  if (!schedule.enabled) return null;
  const now = Date.now();
  if (schedule.kind === "once") return Date.parse(schedule.at) > now ? schedule.at : null;
  const [hour, minute] = schedule.clock.split(":").map(Number);
  const local = new Date(now + SHANGHAI_OFFSET);
  local.setUTCHours(hour, minute, 0, 0);
  for (let day = 0; day < 8; day += 1) {
    const candidate = local.getTime() - SHANGHAI_OFFSET;
    const weekday = (local.getUTCDay() + 6) % 7;
    if (candidate > now && (schedule.kind === "daily" || schedule.weekdays.includes(weekday))) {
      return new Date(candidate).toISOString();
    }
    local.setUTCDate(local.getUTCDate() + 1);
  }
  return null;
}

export function createDemo() {
  const device = { power: true, mode: "cool", temperature: 24, indoor_temperature: 26.4,
    speed: "auto", swing: false, strong: false, heating: false };
  const now = Date.now();
  let nextId = 3;
  const schedules = new Map([[1, { id: 1, name: "睡前自动关机", kind: "daily", clock: "23:30",
    weekdays: [], at: null, action: { power: false }, enabled: true, retry_window: 900, retry_interval: 30 }]]);
  const rules = new Map([[2, { id: 2, name: "高温自动制冷", comparison: "gte", threshold: 28.5,
    action: { power: true, mode: "cool", temperature: 26 }, enabled: true, consecutive_samples: 2,
    hysteresis: 1, cooldown_minutes: 30, weekdays: [], starts_at: null, ends_at: null }]]);
  let automation = { pause_all: false, pause_temperature: false, manual_silence_minutes: 60,
    stale_after_seconds: 300, max_runtime_enabled: false, max_runtime_minutes: 240 };
  const readings = Array.from({ length: 24 }, (_, index) => ({
    observed_at: new Date(now - (23 - index) * 300000).toISOString(),
    energy_kwh: Number((37.2 + index * 0.024).toFixed(2)),
    state: { ...device, indoor_temperature: Number((29.1 - index * 0.12).toFixed(1)) },
  })).reverse();

  function collection(path, method, body) {
    const match = path.match(/^\/(schedules|temperature-rules)(?:\/(\d+))?$/);
    if (!match) throw new Error("访客演示没有此功能");
    const [, name, recordId] = match;
    const isSchedule = name === "schedules";
    const items = isSchedule ? schedules : rules;
    const view = (item) => isSchedule
      ? { ...item, next_at: nextSchedule(item) }
      : { ...item, samples: 0, latched: false, last_trigger: null };
    if (!recordId) {
      if (method === "GET") return Array.from(items.values(), view);
      if (method === "POST") {
        const item = { ...body, id: nextId++ };
        items.set(item.id, item);
        return view(item);
      }
    }
    const id = Number(recordId);
    if (items.has(id)) {
      if (method === "PUT") {
        const item = { ...body, id };
        items.set(id, item);
        return view(item);
      }
      if (method === "DELETE") {
        items.delete(id);
        return null;
      }
    }
    throw new Error("找不到该演示项目");
  }

  function status() {
    const latest = readings[0];
    return {
      label: DEMO_LABEL, timezone: ZONE, freshness: "recent", state: { ...device },
      last_check_at: latest.observed_at, device_report_at: latest.observed_at,
      energy: { current_kwh: latest.energy_kwh, today_kwh: latest.energy_kwh - 37.2, last_24h_kwh: latest.energy_kwh - 37.2 },
    };
  }

  function sample() {
    if (device.power) {
      const delta = device.temperature - device.indoor_temperature;
      device.indoor_temperature = Number((device.indoor_temperature + Math.sign(delta) * Math.min(Math.abs(delta), 0.3)).toFixed(1));
    }
    readings.unshift({ observed_at: new Date().toISOString(), state: { ...device },
      energy_kwh: Number((readings[0].energy_kwh + (device.power ? 0.02 : 0)).toFixed(2)) });
    if (readings.length > 48) readings.pop();
    return status();
  }

  return (path, method, body) => {
    switch (`${method} ${path}`) {
      case "GET /status": return status();
      case "GET /history": return readings.slice();
      case "GET /runs": return [];
      case "GET /automation": return { ...automation };
      case "PUT /automation":
        automation = { ...body };
        return { ...automation };
      case "POST /refresh": return sample();
      case "POST /control":
        for (const field of ["power", "mode", "temperature", "speed", "swing", "strong", "heating"]) {
          if (Object.hasOwn(body, field)) device[field] = body[field];
        }
        return sample();
      default: return collection(path, method, body);
    }
  };
}
