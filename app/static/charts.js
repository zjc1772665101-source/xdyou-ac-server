// Interactive dual-view Canvas 2D trend chart (Indoor/Target Temp & Energy kWh)
// Zero inline styles — 100% Canvas rendering with crisp HiDPI & touch/hover crosshair tooltip.

const MODE_HEX = {
  cool: "#38bdf8",
  heat: "#fb923c",
  dry: "#2dd4bf",
  fan: "#60a5fa",
  auto: "#34d399",
  off: "#94a3b8",
};

function fmtTime(iso, zone) {
  if (!iso) return "--";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function fmtShortTime(iso, zone) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function createTrendChart(canvas, emptyNote) {
  const ctx = canvas.getContext("2d");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let data = [];
  let viewMode = "temp"; // "temp" | "energy"
  let zone = "Asia/Shanghai";
  let theme = "dark";
  let acMode = "cool";
  let hoverIdx = -1;
  let animProgress = 1;
  let animRaf = null;

  function getSeries() {
    const ordered = data.slice().reverse();
    return ordered.map((row) => ({
      time: row.observed_at,
      power: Boolean(row.state?.power),
      indoor: row.state?.indoor_temperature ?? null,
      target: row.state?.temperature ?? null,
      energy: row.energy_kwh ?? null,
      error: row.error || null,
    }));
  }

  function pointerToIndex(clientX) {
    const rect = canvas.getBoundingClientRect();
    const series = getSeries();
    if (series.length < 2 || rect.width <= 0) return -1;
    const padL = 44;
    const padR = 16;
    const rel = (clientX - rect.left - padL) / Math.max(1, rect.width - padL - padR);
    const idx = Math.round(rel * (series.length - 1));
    return Math.max(0, Math.min(series.length - 1, idx));
  }

  canvas.addEventListener("pointermove", (e) => {
    const idx = pointerToIndex(e.clientX);
    if (idx !== hoverIdx) {
      hoverIdx = idx;
      draw();
    }
  });

  canvas.addEventListener("pointerdown", (e) => {
    hoverIdx = pointerToIndex(e.clientX);
    draw();
  });

  canvas.addEventListener("pointerleave", () => {
    if (hoverIdx !== -1) {
      hoverIdx = -1;
      draw();
    }
  });

  function animateIn() {
    if (animRaf) cancelAnimationFrame(animRaf);
    if (reduced) {
      animProgress = 1;
      draw();
      return;
    }
    const start = performance.now();
    const duration = 420;
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      animProgress = 1 - Math.pow(1 - t, 3);
      draw();
      if (t < 1) animRaf = requestAnimationFrame(step);
    };
    animRaf = requestAnimationFrame(step);
  }

  function draw() {
    const series = getSeries();
    const values = series.map((item) => (viewMode === "temp" ? item.indoor : item.energy));
    const valid = values.filter((v) => v != null);

    const hasEnough = valid.length >= 2;
    canvas.hidden = !hasEnough;
    if (emptyNote) emptyNote.hidden = hasEnough;
    if (!hasEnough) return;

    const w = canvas.clientWidth || 400;
    const h = 210;
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const isLight = theme === "light";
    const accent = viewMode === "energy" ? "#34d399" : (MODE_HEX[acMode] || "#38bdf8");
    const gridColor = isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(255, 255, 255, 0.08)";
    const axisColor = isLight ? "rgba(15, 23, 42, 0.56)" : "rgba(226, 232, 240, 0.54)";
    const bandColor = isLight ? "rgba(14, 165, 233, 0.07)" : "rgba(56, 189, 248, 0.07)";

    const padL = 44;
    const padR = 16;
    const padT = 20;
    const padB = 30;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = h - padT - padB;

    let minV = Math.min(...valid);
    let maxV = Math.max(...valid);
    if (viewMode === "temp") {
      const targets = series.filter((s) => s.power && s.target != null).map((s) => s.target);
      if (targets.length) {
        minV = Math.min(minV, ...targets);
        maxV = Math.max(maxV, ...targets);
      }
      const span = Math.max(1.5, maxV - minV);
      minV -= span * 0.16;
      maxV += span * 0.16;
    } else {
      const span = Math.max(0.2, maxV - minV);
      minV = Math.max(0, minV - span * 0.12);
      maxV += span * 0.15;
    }

    const xOf = (idx) => padL + (plotW * idx) / (series.length - 1);
    const yOf = (val) => padT + (plotH * (maxV - val)) / Math.max(0.001, maxV - minV);

    // 1. Power-ON runtime backdrop bands
    if (viewMode === "temp") {
      ctx.fillStyle = bandColor;
      const stepW = plotW / Math.max(1, series.length - 1);
      series.forEach((s, i) => {
        if (!s.power) return;
        const x0 = Math.max(padL, xOf(i) - stepW * 0.5);
        const x1 = Math.min(padL + plotW, xOf(i) + stepW * 0.5);
        ctx.fillRect(x0, padT, x1 - x0, plotH);
      });
    }

    // 2. Horizontal grid & Y labels
    ctx.font = "12px EditorialSerif, ZhiSong, Georgia, serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const ticks = 4;
    for (let i = 0; i < ticks; i++) {
      const val = minV + ((maxV - minV) * i) / (ticks - 1);
      const y = yOf(val);
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();

      ctx.fillStyle = axisColor;
      const lbl = viewMode === "temp" ? `${val.toFixed(1)}°` : val.toFixed(1);
      ctx.fillText(lbl, padL - 7, y);
    }

    // 3. X-axis time anchors (start / mid / end)
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = axisColor;
    const xTicks = [0, Math.floor((series.length - 1) / 2), series.length - 1];
    xTicks.forEach((idx, pos) => {
      if (!series[idx]) return;
      ctx.textAlign = pos === 0 ? "left" : pos === 2 ? "right" : "center";
      ctx.fillText(fmtShortTime(series[idx].time, zone), xOf(idx), h - 18);
    });

    // Clip to animated reveal width
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL - 2, 0, (plotW + 8) * animProgress, h);
    ctx.clip();

    // 4. Optional dashed target temperature line in temp view
    if (viewMode === "temp") {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.28)" : "rgba(248, 250, 252, 0.28)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let started = false;
      series.forEach((s, i) => {
        if (!s.power || s.target == null) {
          started = false;
          return;
        }
        const px = xOf(i);
        const py = yOf(s.target);
        if (started) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
        started = true;
      });
      ctx.stroke();
      ctx.restore();
    }

    // 5. Smooth primary curve + vertical gradient fill
    const segments = [];
    let currentSeg = [];
    series.forEach((s, i) => {
      const v = values[i];
      if (v == null) {
        if (currentSeg.length) segments.push(currentSeg);
        currentSeg = [];
      } else {
        currentSeg.push({ x: xOf(i), y: yOf(v), idx: i });
      }
    });
    if (currentSeg.length) segments.push(currentSeg);

    const areaGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    areaGrad.addColorStop(0, `${accent}48`);
    areaGrad.addColorStop(1, `${accent}00`);

    segments.forEach((pts) => {
      if (pts.length < 2) return;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 0; i < pts.length - 1; i++) {
        const xc = (pts[i].x + pts[i + 1].x) / 2;
        const yc = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);

      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.4;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke();

      // Fill area beneath smooth path
      ctx.lineTo(last.x, padT + plotH);
      ctx.lineTo(pts[0].x, padT + plotH);
      ctx.closePath();
      ctx.fillStyle = areaGrad;
      ctx.fill();
    });

    ctx.restore();

    // 6. Interactive crosshair & glass tooltip
    if (hoverIdx >= 0 && hoverIdx < series.length) {
      const item = series[hoverIdx];
      const val = values[hoverIdx];
      const hx = xOf(hoverIdx);

      ctx.save();
      ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.24)" : "rgba(255, 255, 255, 0.24)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();
      ctx.restore();

      if (val != null) {
        const hy = yOf(val);
        ctx.beginPath();
        ctx.arc(hx, hy, 8, 0, Math.PI * 2);
        ctx.fillStyle = `${accent}36`;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(hx, hy, 4, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = isLight ? "#ffffff" : "#0b111b";
        ctx.stroke();
      }

      // Tooltip card drawn inside canvas
      const line1 = fmtTime(item.time, zone);
      const line2 = viewMode === "temp"
        ? `室温 ${item.indoor ?? "--"}°C · ${item.power ? `设定 ${item.target}°C` : "关机"}`
        : `累计用电 ${item.energy != null ? item.energy.toFixed(2) : "--"} kWh`;

      ctx.font = "500 12px EditorialSerif, ZhiSong, Georgia, serif";
      const tooltipInset = 14;
      const textWidth = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width);
      const tw = Math.min(textWidth + tooltipInset * 2, w - padL - padR);
      const th = 48;
      const bx = Math.min(Math.max(padL, hx - tw / 2), w - padR - tw);
      const by = 6;

      ctx.fillStyle = isLight ? "rgba(255, 255, 255, 0.94)" : "rgba(14, 20, 30, 0.92)";
      ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, th, 16);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = axisColor;
      ctx.fillText(line1, bx + tooltipInset, by + 9, tw - tooltipInset * 2);
      ctx.fillStyle = isLight ? "#0f172a" : "#f8fafc";
      ctx.fillText(line2, bx + tooltipInset, by + 25, tw - tooltipInset * 2);
    }
  }

  return {
    setData(history, opts = {}) {
      data = history || [];
      if (opts.zone) zone = opts.zone;
      if (opts.theme) theme = opts.theme;
      if (opts.mode) acMode = opts.mode;
      hoverIdx = -1;
      animateIn();
    },
    setViewMode(mode) {
      if (viewMode === mode) return;
      viewMode = mode;
      hoverIdx = -1;
      animateIn();
    },
    setAppearance(opts) {
      if (opts.theme) theme = opts.theme;
      if (opts.mode) acMode = opts.mode;
      draw();
    },
    resize() {
      draw();
    },
  };
}
