// Drawing tools on a canvas layered over the chart's main pane.
// Points are stored as { t: unix seconds (UTC), p: price }, so drawings stay in place when you
// zoom, scroll, reload or switch timeframes. Saved per symbol in localStorage.
import { store, fmt } from "./util.js";

export const TOOLS = ["cursor", "trend", "ray", "hline", "rect", "fib", "measure", "alert", "eraser"];
const TWO_POINT = new Set(["trend", "ray", "rect", "fib", "measure"]);
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];

export function createDrawingLayer({ chart, container, getSeries, getCandles, toChartTime, fromChartTime, getDecimals, colors, onAlertPoint, onToolChange }) {
  const canvas = document.createElement("canvas");
  canvas.className = "draw-layer";
  container.append(canvas);
  const ctx = canvas.getContext("2d");

  let tool = "cursor", magnet = store.get("magnet", true);
  let drawings = [], storageKey = null;
  let draft = null, awaitingSecond = false, dragStart = null, hover = null;
  let dirty = true, lastSig = "";

  // ---------- coordinate conversion ----------
  // The chart positions bars by index ("logical"), so map times to fractional bar indexes.
  function timeToLogical(ct) {
    const c = getCandles(), n = c.length;
    if (!n) return null;
    const stepStart = n > 1 ? c[1].time - c[0].time : 60;
    const stepEnd = n > 1 ? c[n - 1].time - c[n - 2].time : 60;
    if (ct <= c[0].time) return (ct - c[0].time) / stepStart;
    if (ct >= c[n - 1].time) return n - 1 + (ct - c[n - 1].time) / stepEnd;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid].time <= ct) lo = mid; else hi = mid; }
    return lo + (ct - c[lo].time) / (c[hi].time - c[lo].time);
  }
  function logicalToTime(l) {
    const c = getCandles(), n = c.length;
    if (!n) return null;
    const stepStart = n > 1 ? c[1].time - c[0].time : 60;
    const stepEnd = n > 1 ? c[n - 1].time - c[n - 2].time : 60;
    if (l <= 0) return c[0].time + l * stepStart;
    if (l >= n - 1) return c[n - 1].time + (l - (n - 1)) * stepEnd;
    const i = Math.floor(l);
    return c[i].time + (l - i) * (c[i + 1].time - c[i].time);
  }
  function toXY(pt) {
    const l = timeToLogical(toChartTime(pt.t));
    const x = l == null ? null : chart.timeScale().logicalToCoordinate(l);
    const y = getSeries()?.priceToCoordinate(pt.p);
    return x == null || y == null ? null : { x, y };
  }
  function fromXY(x, y) {
    const l = chart.timeScale().coordinateToLogical(x);
    let p = getSeries()?.coordinateToPrice(y);
    if (l == null || p == null) return null;
    if (magnet) p = snap(Math.round(l), y, p);
    const t = Math.round(fromChartTime(logicalToTime(l)));
    return Number.isFinite(t) && Number.isFinite(p) ? { t, p } : null;
  }
  // Magnet: snap to the nearest open/high/low/close of the bar under the cursor when within 14px.
  function snap(index, y, price) {
    const bar = getCandles()[index];
    if (!bar) return price;
    let best = price, bestDist = 14;
    for (const v of [bar.open, bar.high, bar.low, bar.close]) {
      const vy = getSeries().priceToCoordinate(v);
      if (vy != null && Math.abs(vy - y) < bestDist) { bestDist = Math.abs(vy - y); best = v; }
    }
    return best;
  }

  // ---------- drawing ----------
  const pane = () => ({ w: chart.timeScale().width(), h: chart.panes()[0]?.getHeight() ?? container.clientHeight });

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = container.clientWidth, h = container.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function label(text, x, y, color, align = "left") {
    ctx.font = "600 11px ui-monospace, 'JetBrains Mono', 'Cascadia Code', monospace";
    const w = ctx.measureText(text).width + 10;
    const lx = align === "right" ? x - w : x;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.9;
    roundRect(lx, y - 9, w, 18, 4); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#0b1020";
    ctx.fillText(text, lx + 5, y + 4);
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function handle(p, color) {
    ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = colors().bg; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = color; ctx.stroke();
  }

  function drawShape(d, highlighted) {
    const pts = d.points.map(toXY);
    if (pts.some((p) => !p)) return;
    const { w } = pane();
    const col = d.type === "measure" ? (d.points[1].p >= d.points[0].p ? colors().up : colors().down) : colors().draw;
    const dec = getDecimals();
    ctx.strokeStyle = col;
    ctx.lineWidth = highlighted ? 2.5 : 1.6;
    ctx.setLineDash([]);
    ctx.shadowColor = col;
    ctx.shadowBlur = highlighted ? 12 : 6;
    const [a, b] = pts;

    if (d.type === "trend" || d.type === "ray") {
      let end = b;
      if (d.type === "ray" && b.x !== a.x) {
        const ex = b.x > a.x ? w : 0;
        end = { x: ex, y: a.y + ((b.y - a.y) * (ex - a.x)) / (b.x - a.x) };
      }
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(end.x, end.y); ctx.stroke();
      ctx.shadowBlur = 0;
      if (highlighted) { handle(a, col); handle(b, col); }
    } else if (d.type === "hline") {
      ctx.beginPath(); ctx.moveTo(0, a.y); ctx.lineTo(w, a.y); ctx.stroke();
      ctx.shadowBlur = 0;
      label(fmt(d.points[0].p, dec), w - 4, a.y, col, "right");
    } else if (d.type === "rect") {
      ctx.fillStyle = col; ctx.globalAlpha = 0.1;
      ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.globalAlpha = 1;
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.shadowBlur = 0;
    } else if (d.type === "fib") {
      const [p0, p1] = [d.points[0].p, d.points[1].p];
      const x0 = Math.min(a.x, b.x);
      const fibCols = colors().fib;
      ctx.shadowBlur = 0;
      FIB_LEVELS.forEach((lvl, i) => {
        const price = p1 - (p1 - p0) * lvl;
        const y = getSeries().priceToCoordinate(price);
        if (y == null) return;
        const next = FIB_LEVELS[i + 1];
        if (next !== undefined) {
          const y2 = getSeries().priceToCoordinate(p1 - (p1 - p0) * next);
          if (y2 != null) { ctx.fillStyle = fibCols[i % fibCols.length]; ctx.globalAlpha = 0.07; ctx.fillRect(x0, Math.min(y, y2), w - x0, Math.abs(y2 - y)); ctx.globalAlpha = 1; }
        }
        ctx.strokeStyle = fibCols[i % fibCols.length];
        ctx.lineWidth = lvl === 0.618 || lvl === 0.5 ? 1.6 : 1;
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(w, y); ctx.stroke();
        ctx.font = "600 11px ui-monospace, 'JetBrains Mono', monospace";
        ctx.fillStyle = fibCols[i % fibCols.length];
        ctx.fillText(`${lvl} (${fmt(price, dec)})`, x0 + 4, y - 4);
      });
      ctx.setLineDash([4, 4]); ctx.strokeStyle = colors().draw; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
    } else if (d.type === "measure") {
      ctx.fillStyle = col; ctx.globalAlpha = 0.12;
      ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
      const dp = d.points[1].p - d.points[0].p, pct = (dp / d.points[0].p) * 100;
      const bars = Math.round(timeToLogical(toChartTime(d.points[1].t)) - timeToLogical(toChartTime(d.points[0].t)));
      label(`${dp >= 0 ? "+" : ""}${fmt(dp, dec)}  (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)  ${bars} bars`,
            (a.x + b.x) / 2 - 80, b.y + (b.y >= a.y ? 16 : -16), col);
    }
    ctx.shadowBlur = 0;
  }

  function render() {
    resize();
    const { w, h } = pane();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
    for (const d of drawings) drawShape(d, d === hover);
    if (draft) drawShape(draft, true);
    ctx.restore();
  }

  // Redraw only when the view changed: a cheap per-frame check instead of hooking every chart event.
  function loop() {
    try {
      const s = getSeries();
      const r = getCandles().length ? chart.timeScale().getVisibleLogicalRange() : null;
      const sig = s && r ? `${r.from},${r.to},${s.coordinateToPrice(0)},${s.coordinateToPrice(200)},${container.clientWidth},${container.clientHeight},${pane().h}` : "";
      if (dirty || sig !== lastSig) { lastSig = sig; dirty = false; if (sig) render(); }
    } catch {
      dirty = true; // the chart was mid-rebuild (e.g. switching symbol); try again next frame
    } finally {
      requestAnimationFrame(loop);
    }
  }
  requestAnimationFrame(loop);

  // ---------- hit testing (for the eraser) ----------
  function distToSegment(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }
  function hitTest(p) {
    const { w } = pane();
    for (let i = drawings.length - 1; i >= 0; i--) {
      const d = drawings[i], pts = d.points.map(toXY);
      if (pts.some((q) => !q)) continue;
      const [a, b] = pts;
      let hit = false;
      if (d.type === "hline") hit = Math.abs(p.y - a.y) < 6;
      else if (d.type === "trend") hit = distToSegment(p, a, b) < 6;
      else if (d.type === "ray") hit = distToSegment(p, a, { x: b.x > a.x ? w : 0, y: b.x === a.x ? b.y : a.y + ((b.y - a.y) * ((b.x > a.x ? w : 0) - a.x)) / (b.x - a.x) }) < 6;
      else if (d.type === "fib") hit = p.x >= Math.min(a.x, b.x) - 6 && p.y >= Math.min(a.y, b.y) - 6 && p.y <= Math.max(a.y, b.y) + 6;
      else hit = p.x >= Math.min(a.x, b.x) - 6 && p.x <= Math.max(a.x, b.x) + 6 && p.y >= Math.min(a.y, b.y) - 6 && p.y <= Math.max(a.y, b.y) + 6;
      if (hit) return d;
    }
    return null;
  }

  // ---------- interaction ----------
  const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const inPane = (p) => { const { w, h } = pane(); return p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h; };

  function save() { if (storageKey) store.set(storageKey, drawings); dirty = true; }
  function finish() {
    if (draft && TWO_POINT.has(draft.type)) {
      const [a, b] = draft.points.map(toXY);
      if (a && b && Math.hypot(a.x - b.x, a.y - b.y) > 3) drawings.push(draft);
    } else if (draft) drawings.push(draft);
    draft = null; awaitingSecond = false; dragStart = null;
    save();
    setTool("cursor");
  }

  canvas.addEventListener("pointerdown", (e) => {
    const p = local(e);
    if (!inPane(p) || e.button !== 0) return;
    const pt = fromXY(p.x, p.y);
    if (!pt) return;
    if (tool === "eraser") {
      const d = hitTest(p);
      if (d) { drawings = drawings.filter((x) => x !== d); hover = null; save(); }
      return;
    }
    if (tool === "alert") { onAlertPoint?.(pt.p); setTool("cursor"); return; }
    if (tool === "hline") { draft = { type: "hline", points: [pt] }; finish(); return; }
    if (!TWO_POINT.has(tool)) return;
    if (draft && awaitingSecond) { draft.points[1] = pt; finish(); return; }
    draft = { type: tool, points: [pt, { ...pt }] };
    dragStart = p;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    const p = local(e);
    if (draft) {
      const pt = fromXY(p.x, p.y);
      if (pt) { draft.points[1] = pt; dirty = true; }
    } else if (tool === "eraser") {
      const h = hitTest(p);
      if (h !== hover) { hover = h; dirty = true; }
    }
  });
  canvas.addEventListener("pointerup", (e) => {
    if (!draft || awaitingSecond || !dragStart) return;
    const p = local(e);
    if (Math.hypot(p.x - dragStart.x, p.y - dragStart.y) > 5) finish(); // dragged: done
    else awaitingSecond = true;                                          // clicked: wait for a second click
  });
  canvas.addEventListener("wheel", (e) => { // let the chart keep zooming while a tool is selected
    canvas.style.pointerEvents = "none";
    const under = document.elementFromPoint(e.clientX, e.clientY);
    canvas.style.pointerEvents = "";
    under?.dispatchEvent(new WheelEvent("wheel", e));
    e.preventDefault();
  }, { passive: false });

  function setTool(t) {
    tool = TOOLS.includes(t) ? t : "cursor";
    draft = null; awaitingSecond = false; hover = null; dirty = true;
    canvas.classList.toggle("active", tool !== "cursor");
    canvas.dataset.tool = tool;
    onToolChange?.(tool);
  }

  return {
    setTool,
    get tool() { return tool; },
    get magnet() { return magnet; },
    toggleMagnet() { magnet = !magnet; store.set("magnet", magnet); return magnet; },
    load(key) { storageKey = key; drawings = store.get(key, []); draft = null; dirty = true; },
    clear() { drawings = []; save(); },
    count: () => drawings.length,
    redraw() { dirty = true; },
    cancel() { if (draft || tool !== "cursor") setTool("cursor"); },
  };
}
