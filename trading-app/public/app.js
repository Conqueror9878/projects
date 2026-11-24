// ChartDesk front end: chart, live data, indicators, watchlist, lists, alerts, drawings and AI.
import { sma, ema, bollinger, rsi, macd, stochastic, atr, vwap, heikinAshi } from "./indicators.js";
import { TIMEFRAMES, TF_IDS, isIntraday, bucketStart, decimalsFor, tfLabel } from "./timeframes.js";
import { LISTS } from "./lists.js";
import { createDrawingLayer } from "./drawings.js";
import { createAlerts } from "./alerts.js";
import { createSearch } from "./search.js";
import { createAI } from "./ai.js";
import { initPush } from "./push.js";
import { $, $$, store, initSync, keyOf, displaySymbol, esc, fmt, fmtVol, fmtPct, cssVar, toast } from "./util.js";

await initSync(); // watchlist, indicator settings and drawings shared across your devices

const LC = window.LightweightCharts;

// ---------- state ----------
const DEFAULT_WATCHLIST = [
  { market: "crypto", symbol: "BTC-USD" }, { market: "crypto", symbol: "ETH-USD" }, { market: "crypto", symbol: "SOL-USD" },
  { market: "stock", symbol: "AAPL" }, { market: "stock", symbol: "NVDA" }, { market: "stock", symbol: "TSLA" }, { market: "stock", symbol: "SPY" },
  { market: "forex", symbol: "EURUSD=X" }, { market: "forex", symbol: "GBPUSD=X" }, { market: "forex", symbol: "USDJPY=X" },
];
const IND_DEFAULTS = {
  sma: { on: false, period: 20 }, sma2: { on: false, period: 200 }, ema: { on: true, period: 50 }, ema2: { on: false, period: 21 },
  bb: { on: false, period: 20, mult: 2 }, vwap: { on: false }, volma: { on: false, period: 20 },
  rsi: { on: false, period: 14 }, macd: { on: false, fast: 12, slow: 26, signal: 9 },
  stoch: { on: false, period: 14, smooth: 3, d: 3 }, atr: { on: false, period: 14 },
};
const savedInd = store.get("ind", {});
const CHART_TYPES = ["candles", "hollow", "heikin", "bars", "line", "area"];

const state = {
  market: store.get("market", "crypto"),
  symbol: store.get("symbol", "BTC-USD"),
  tf: TF_IDS.includes(store.get("tf", "1h")) ? store.get("tf", "1h") : "1h",
  chartType: CHART_TYPES.includes(store.get("chartType")) ? store.get("chartType") : "candles",
  ind: Object.fromEntries(Object.entries(IND_DEFAULTS).map(([k, v]) => [k, { ...v, ...(savedInd[k] || {}) }])),
  watchlist: store.get("watchlist", DEFAULT_WATCHLIST),
  theme: store.get("theme", window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark"),
  tab: store.get("tab", "watch"),
  openLists: new Set(store.get("openLists", ["crypto"])),
  candles: [],          // bars in chart time (see toChartTime)
  decimals: 2,
  name: null,
  loadedKey: null,
  quotes: new Map(),
  aiLevels: null,
};
{
  const params = new URLSearchParams(location.search);
  const m = params.get("market"), sym = params.get("symbol");
  if (["crypto", "stock", "forex"].includes(m) && sym) { state.market = m; state.symbol = sym; }
  if (location.search) history.replaceState(null, "", "/");
}
const save = () => {
  store.set("market", state.market); store.set("symbol", state.symbol); store.set("tf", state.tf);
  store.set("chartType", state.chartType); store.set("ind", state.ind); store.set("watchlist", state.watchlist);
  store.set("theme", state.theme); store.set("tab", state.tab); store.set("openLists", [...state.openLists]);
};

// The chart library shows times in UTC. Shift intraday bars so the axis shows your local time.
// Use ONE offset (today's) for every bar: per-bar offsets would map two different hours onto the same
// local time when clocks fall back for daylight saving, and the chart requires strictly increasing times.
// Daily and longer bars stay as-is so the date doesn't slip to the previous day.
const TZ_SHIFT = new Date().getTimezoneOffset() * 60;
const toChartTime = (t) => (isIntraday(state.tf) ? t - TZ_SHIFT : t);
const fromChartTime = (ct) => (isIntraday(state.tf) ? ct + TZ_SHIFT : ct);
const priceFormat = (extra = 0) => ({ type: "price", precision: state.decimals + extra, minMove: 10 ** -(state.decimals + extra) });

// ---------- chart ----------
let C = {};
const palette = () => ({
  bg: cssVar("--bg"), text: cssVar("--text"), muted: cssVar("--muted"), border: cssVar("--border"), grid: cssVar("--grid"),
  up: cssVar("--up"), down: cssVar("--down"), accent: cssVar("--accent"), accent2: cssVar("--accent-2"), draw: cssVar("--draw"),
});

const chart = LC.createChart($("#chart"), { autoSize: true });
let mainSeries = null;
const volumeSeries = chart.addSeries(LC.HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
const watermark = LC.createTextWatermark(chart.panes()[0], { horzAlign: "center", vertAlign: "center", lines: [] });

function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  $('meta[name="theme-color"]').content = state.theme === "dark" ? "#05080f" : "#e9eef6";
  C = palette();
  chart.applyOptions({
    layout: {
      background: { type: "solid", color: "transparent" }, textColor: C.muted, fontSize: 11,
      fontFamily: "ui-monospace, 'JetBrains Mono', 'Cascadia Code', monospace",
      panes: { separatorColor: C.border },
    },
    grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
    rightPriceScale: { borderColor: C.border },
    timeScale: { borderColor: C.border, timeVisible: isIntraday(state.tf), secondsVisible: false, rightOffset: 8 },
    crosshair: {
      mode: LC.CrosshairMode.Normal,
      vertLine: { color: C.accent + "99", labelBackgroundColor: C.accent, style: 3 },
      horzLine: { color: C.accent + "99", labelBackgroundColor: C.accent, style: 3 },
    },
  });
  watermark.applyOptions({ lines: [
    { text: displaySymbol(state.symbol), color: state.theme === "dark" ? "rgba(140,200,255,0.06)" : "rgba(20,40,90,0.06)", fontSize: 76, fontStyle: "bold" },
    { text: `${tfLabel(state.tf)} · ${state.market.toUpperCase()}`, color: state.theme === "dark" ? "rgba(140,200,255,0.07)" : "rgba(20,40,90,0.07)", fontSize: 18 },
  ] });
}

function mainSeriesDef() {
  const { up, down, accent } = C;
  const pf = priceFormat();
  const anim = LC.LastPriceAnimationMode?.Continuous ?? 0;
  switch (state.chartType) {
    case "line": return [LC.LineSeries, { color: accent, lineWidth: 2, priceFormat: pf, lastPriceAnimation: anim }];
    case "area": return [LC.AreaSeries, { lineColor: accent, topColor: accent + "55", bottomColor: accent + "00", lineWidth: 2, priceFormat: pf, lastPriceAnimation: anim }];
    case "bars": return [LC.BarSeries, { upColor: up, downColor: down, priceFormat: pf }];
    case "hollow": return [LC.CandlestickSeries, { upColor: "rgba(0,0,0,0)", downColor: down, borderVisible: true, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down, priceFormat: pf }];
    default: return [LC.CandlestickSeries, { upColor: up, downColor: down, borderVisible: false, wickUpColor: up, wickDownColor: down, priceFormat: pf }];
  }
}
const mainData = (candles) => state.chartType === "heikin" ? heikinAshi(candles)
  : state.chartType === "line" || state.chartType === "area" ? candles.map((c) => ({ time: c.time, value: c.close })) : candles;
const mainLast = () => {
  const bar = state.candles.at(-1);
  if (state.chartType === "heikin") return heikinAshi(state.candles).at(-1);
  if (state.chartType === "line" || state.chartType === "area") return { time: bar.time, value: bar.close };
  return bar;
};

function buildMain() {
  if (mainSeries) chart.removeSeries(mainSeries);
  const [def, opts] = mainSeriesDef();
  mainSeries = chart.addSeries(def, opts, 0);
  if (state.candles.length) mainSeries.setData(mainData(state.candles));
  priceLines = [];
  refreshPriceLines();
}

const volumeData = (candles) => candles.map((c) => ({ time: c.time, value: c.volume, color: (c.close >= c.open ? C.up : C.down) + "55" }));

// ---------- indicators ----------
const line = (color, extra = {}) => ({ color, lineWidth: 1.6, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...extra });
const guide = (s, price, color) => s.createPriceLine({ price, color, lineStyle: 2, lineWidth: 1, axisLabelVisible: false });

const IND = {
  sma:  { group: "Overlays", color: "#fbbf24", name: (c) => `SMA ${c.period}`, params: [["period", "Period", 1, 500]],
          build: () => [chart.addSeries(LC.LineSeries, line("#fbbf24"), 0)], data: (cd, [s], c) => s.setData(sma(cd, c.period)) },
  sma2: { group: "Overlays", color: "#f472b6", name: (c) => `SMA ${c.period}`, params: [["period", "Period", 1, 500]],
          build: () => [chart.addSeries(LC.LineSeries, line("#f472b6"), 0)], data: (cd, [s], c) => s.setData(sma(cd, c.period)) },
  ema:  { group: "Overlays", color: "#38bdf8", name: (c) => `EMA ${c.period}`, params: [["period", "Period", 1, 500]],
          build: () => [chart.addSeries(LC.LineSeries, line("#38bdf8"), 0)], data: (cd, [s], c) => s.setData(ema(cd, c.period)) },
  ema2: { group: "Overlays", color: "#34d399", name: (c) => `EMA ${c.period}`, params: [["period", "Period", 1, 500]],
          build: () => [chart.addSeries(LC.LineSeries, line("#34d399"), 0)], data: (cd, [s], c) => s.setData(ema(cd, c.period)) },
  bb:   { group: "Overlays", color: "#a78bfa", name: (c) => `BB ${c.period} ${c.mult}`, params: [["period", "Period", 2, 200], ["mult", "Std dev", 0.5, 5, 0.5]],
          build: () => [line("#a78bfa"), line("#a78bfa88", { lineStyle: 2 }), line("#a78bfa")].map((o) => chart.addSeries(LC.LineSeries, o, 0)),
          data: (cd, [u, m, l], c) => { const b = bollinger(cd, c.period, c.mult); u.setData(b.upper); m.setData(b.middle); l.setData(b.lower); } },
  vwap: { group: "Overlays", color: "#f97316", name: () => "VWAP", params: [], note: "intraday",
          build: () => [chart.addSeries(LC.LineSeries, line("#f97316", { lineWidth: 2 }), 0)],
          data: (cd, [s]) => s.setData(isIntraday(state.tf) ? vwap(cd) : []) },
  volma: { group: "Overlays", color: "#94a3b8", name: (c) => `Vol MA ${c.period}`, params: [["period", "Period", 2, 200]],
          build: () => [chart.addSeries(LC.LineSeries, line("#94a3b8", { priceScaleId: "vol" }), 0)],
          data: (cd, [s], c) => s.setData(sma(cd, c.period, "volume")) },
  rsi:  { group: "Oscillators", pane: true, color: "#c084fc", name: (c) => `RSI ${c.period}`, params: [["period", "Period", 2, 100]],
          build: (p) => {
            const s = chart.addSeries(LC.LineSeries, line("#c084fc", { lastValueVisible: true, priceFormat: { type: "price", precision: 1, minMove: 0.1 } }), p);
            guide(s, 70, C.down + "88"); guide(s, 30, C.up + "88"); guide(s, 50, C.muted + "44");
            return [s];
          },
          data: (cd, [s], c) => s.setData(rsi(cd, c.period)) },
  macd: { group: "Oscillators", pane: true, color: "#38bdf8", name: (c) => `MACD ${c.fast} ${c.slow} ${c.signal}`,
          params: [["fast", "Fast", 2, 100], ["slow", "Slow", 2, 200], ["signal", "Signal", 2, 100]],
          build: (p) => {
            const pf = priceFormat(1); // MACD is in price units; tiny forex prices need extra decimals
            return [
              chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: pf }, p),
              chart.addSeries(LC.LineSeries, line("#38bdf8", { priceFormat: pf, lastValueVisible: true }), p),
              chart.addSeries(LC.LineSeries, line("#fb923c", { priceFormat: pf }), p),
            ];
          },
          data: (cd, [h, m, s], c) => {
            const r = macd(cd, c.fast, c.slow, c.signal);
            h.setData(r.histogram.map((p) => ({ ...p, color: (p.value >= 0 ? C.up : C.down) + "99" })));
            m.setData(r.macd); s.setData(r.signal);
          } },
  stoch: { group: "Oscillators", pane: true, color: "#22d3ee", name: (c) => `Stoch ${c.period} ${c.smooth} ${c.d}`,
          params: [["period", "%K", 2, 100], ["smooth", "Smooth", 1, 20], ["d", "%D", 1, 20]],
          build: (p) => {
            const pf = { type: "price", precision: 1, minMove: 0.1 };
            const k = chart.addSeries(LC.LineSeries, line("#22d3ee", { priceFormat: pf, lastValueVisible: true }), p);
            const d = chart.addSeries(LC.LineSeries, line("#f472b6", { priceFormat: pf }), p);
            guide(k, 80, C.down + "88"); guide(k, 20, C.up + "88");
            return [k, d];
          },
          data: (cd, [k, d], c) => { const r = stochastic(cd, c.period, c.smooth, c.d); k.setData(r.k); d.setData(r.d); } },
  atr:  { group: "Oscillators", pane: true, color: "#fbbf24", name: (c) => `ATR ${c.period}`, params: [["period", "Period", 1, 100]],
          build: (p) => [chart.addSeries(LC.LineSeries, line("#fbbf24", { priceFormat: priceFormat(), lastValueVisible: true }), p)],
          data: (cd, [s], c) => s.setData(atr(cd, c.period)) },
};

const activeSeries = new Map(); // indicator id -> series[]

function rebuildIndicators() {
  for (const list of activeSeries.values()) list.forEach((s) => chart.removeSeries(s));
  activeSeries.clear();
  while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);
  let pane = 1;
  for (const [id, def] of Object.entries(IND)) {
    if (state.ind[id].on) activeSeries.set(id, def.build(def.pane ? pane++ : 0));
  }
  chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? 3.2 : 1));
  $("#ind-count").textContent = activeSeries.size || "";
  updateIndicators();
}

function updateIndicators() {
  if (!state.candles.length) return;
  for (const [id, list] of activeSeries) IND[id].data(state.candles, list, state.ind[id]);
  renderLegend();
}

let indTimer = null;
function scheduleIndicatorUpdate() { // live ticks can arrive many times a second; recompute at most once a second
  if (indTimer) return;
  indTimer = setTimeout(() => { indTimer = null; updateIndicators(); }, 1000);
}

function renderIndPanel() {
  const groups = ["Overlays", "Oscillators"];
  $("#ind-panel").innerHTML = groups.map((g) => `<div class="ind-group">${g}</div>` +
    Object.entries(IND).filter(([, d]) => d.group === g).map(([id, d]) => `
      <div class="ind-row">
        <label><input type="checkbox" class="switch" data-id="${id}" ${state.ind[id].on ? "checked" : ""}>
          <span class="ind-swatch" style="background:${d.color};color:${d.color}"></span>${esc(d.name(state.ind[id]).replace(/[\d.\s]+$/, ""))}${d.note ? ` <span class="muted small">(${d.note})</span>` : ""}</label>
        <span></span>
        <div class="ind-params">${d.params.map(([k, label, min, max, step = 1]) =>
          `<input type="number" data-id="${id}" data-k="${k}" value="${state.ind[id][k]}" min="${min}" max="${max}" step="${step}" title="${esc(label)}" aria-label="${esc(d.name(state.ind[id]))} ${esc(label)}">`).join("")}</div>
      </div>`).join("")).join("");
}

$("#ind-panel").addEventListener("change", (e) => {
  const { id, k } = e.target.dataset;
  if (!id) return;
  if (e.target.classList.contains("switch")) {
    state.ind[id].on = e.target.checked;
    rebuildIndicators();
  } else if (k) {
    const v = Number(e.target.value), min = Number(e.target.min), max = Number(e.target.max);
    if (!Number.isFinite(v)) return;
    state.ind[id][k] = Math.min(max, Math.max(min, v));
    e.target.value = state.ind[id][k];
    if (state.ind[id].on) updateIndicators();
  }
  save();
});
$("#ind-btn").addEventListener("click", (e) => {
  e.stopPropagation();
  const p = $("#ind-panel");
  p.hidden = !p.hidden;
  $("#ind-btn").setAttribute("aria-expanded", String(!p.hidden));
});
document.addEventListener("click", (e) => { if (!e.target.closest(".ind-wrap")) { $("#ind-panel").hidden = true; $("#ind-btn").setAttribute("aria-expanded", "false"); } });

// ---------- price lines: alerts + AI levels ----------
let priceLines = [];
function refreshPriceLines() {
  if (!mainSeries) return;
  priceLines.forEach((pl) => { try { mainSeries.removePriceLine(pl); } catch { /* already gone */ } });
  priceLines = [];
  for (const a of alerts.forSymbol(state.market, state.symbol)) {
    priceLines.push(mainSeries.createPriceLine({ price: a.price, color: a.triggered ? C.muted : C.accent2, lineStyle: 2, lineWidth: 1, axisLabelVisible: true, title: a.triggered ? "alert ✓" : "🔔 alert" }));
  }
  if (state.aiLevels) {
    state.aiLevels.support.forEach((p, i) => priceLines.push(mainSeries.createPriceLine({ price: p, color: C.up, lineStyle: 3, lineWidth: 1, axisLabelVisible: true, title: `AI S${i + 1}` })));
    state.aiLevels.resistance.forEach((p, i) => priceLines.push(mainSeries.createPriceLine({ price: p, color: C.down, lineStyle: 3, lineWidth: 1, axisLabelVisible: true, title: `AI R${i + 1}` })));
  }
}

// ---------- legend + ticker ----------
let hover = null; // crosshair param while hovering
function valueAt(series) {
  try { return (hover?.seriesData?.get(series) ?? series.data().at(-1))?.value; } catch { return null; }
}
function renderLegend() {
  const bar = (hover?.time != null && state.candles.find((c) => c.time === hover.time)) || state.candles.at(-1);
  if (!bar) { $("#legend-ohlc").textContent = ""; $("#legend-ind").textContent = ""; return; }
  const d = state.decimals, chg = bar.close - bar.open, pct = bar.open ? (chg / bar.open) * 100 : 0, cls = chg >= 0 ? "up" : "down";
  $("#legend-ohlc").innerHTML =
    `O <b>${fmt(bar.open, d)}</b> H <b>${fmt(bar.high, d)}</b> L <b>${fmt(bar.low, d)}</b> C <b class="${cls}">${fmt(bar.close, d)}</b> ` +
    `<span class="${cls}">${chg >= 0 ? "+" : ""}${fmt(chg, d)} (${fmtPct(pct)})</span>` + (bar.volume ? ` · Vol <b>${fmtVol(bar.volume)}</b>` : "");
  $("#legend-ind").innerHTML = [...activeSeries].map(([id, list]) => {
    const def = IND[id];
    const dec = ["rsi", "stoch"].includes(id) ? 1 : id === "macd" ? d + 1 : id === "volma" ? 0 : d;
    const vals = (id === "macd" ? list.slice(1) : id === "bb" ? [list[0], list[2]] : list).map(valueAt).filter((v) => v != null);
    return `<span style="color:${def.color}">${esc(def.name(state.ind[id]))} <b>${vals.map((v) => id === "volma" ? fmtVol(v) : fmt(v, dec)).join(" ")}</b></span>`;
  }).join("");
}
chart.subscribeCrosshairMove((param) => { hover = param.time ? param : null; renderLegend(); });

let lastTickerPrice = null;
function renderTicker() {
  const last = state.candles.at(-1);
  if (!last) return;
  const price = last.close, d = state.decimals;
  const q = state.quotes.get(keyOf(state.market, state.symbol));
  $("#t-sym").textContent = displaySymbol(state.symbol);
  $("#t-name").textContent = state.name || state.market;
  const el = $("#t-price");
  el.textContent = fmt(price, d);
  if (lastTickerPrice != null && price !== lastTickerPrice) {
    el.classList.remove("flash-up", "flash-down");
    void el.offsetWidth; // restart the animation
    el.classList.add(price > lastTickerPrice ? "flash-up" : "flash-down");
    clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove("flash-up", "flash-down"), 600);
  }
  lastTickerPrice = price;
  if (q?.prev) {
    const chg = price - q.prev, pct = (chg / q.prev) * 100;
    $("#t-chg").className = `t-chg ${chg >= 0 ? "up" : "down"}`;
    $("#t-chg").textContent = `${chg >= 0 ? "+" : ""}${fmt(chg, d)} (${fmtPct(pct)}) ${state.market === "crypto" ? "24h" : "today"}`;
  } else $("#t-chg").textContent = "";
  document.title = `${displaySymbol(state.symbol)} ${fmt(price, d)} · ChartDesk`;
}

// ---------- loading data ----------
let loadId = 0;
function showStatus(msg, loading = false) {
  const el = $("#status");
  el.hidden = !msg;
  el.textContent = msg || "";
  el.classList.toggle("loading", loading);
}

async function loadChart({ fit = true } = {}) {
  const id = ++loadId;
  stopLive();
  showStatus("Loading…", true);
  highlightControls();
  try {
    const res = await fetch(`/api/candles?market=${state.market}&symbol=${encodeURIComponent(state.symbol)}&tf=${state.tf}`);
    const body = await res.json();
    if (id !== loadId) return; // a newer request superseded this one
    if (!res.ok) throw new Error(body.error || "Failed to load");
    state.symbol = body.symbol;
    state.name = body.name;
    state.candles = body.candles.map((c) => ({ ...c, time: toChartTime(c.time) }));
    state.decimals = decimalsFor(state.market, state.candles.at(-1).close);
    const key = keyOf(state.market, state.symbol);
    const symbolChanged = key !== state.loadedKey;
    if (symbolChanged) { state.aiLevels = null; lastTickerPrice = null; }
    applyTheme();
    buildMain();
    volumeSeries.setData(state.candles.some((c) => c.volume > 0) ? volumeData(state.candles) : []);
    rebuildIndicators();
    if (fit) {
      const n = state.candles.length;
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(-4, n - 160), to: n + 8 });
    }
    drawings.load(`draw:${key}`);
    if (symbolChanged) { state.loadedKey = key; ai.reset(); }
    showStatus(null);
    renderTicker(); renderLegend(); save();
    renderWatchlist(); renderAlerts();
    $("#sb-source").textContent = state.market === "crypto" ? "Coinbase · real time" : state.market === "stock" ? "Yahoo Finance · ~15 min delayed" : "Yahoo Finance";
    startLive();
    if (symbolChanged) refreshQuotes();
  } catch (e) {
    if (id === loadId) showStatus(`${e.message}. Try searching for the symbol.`);
  }
}

function openSymbol(market, symbol) {
  if (market === state.market && symbol === state.symbol) return;
  Object.assign(state, { market, symbol });
  loadChart();
}

// ---------- live updates ----------
// Crypto: Coinbase websocket (every trade). Stocks/forex: poll the server every 15 s.
let ws = null, pollTimer = null, wsRetry = null;

function setConn(text, ok) { const el = $("#sb-conn"); el.textContent = text; el.className = `sb-dot ${ok ? "ok" : ok === false ? "bad" : ""}`; }

function stopLive() { clearInterval(pollTimer); pollTimer = null; $("#live").hidden = true; }

function applyTick(price, size, tsSec) {
  const t = toChartTime(bucketStart(state.tf, tsSec));
  const last = state.candles.at(-1);
  if (!last || t < last.time) return;
  let bar;
  if (t > last.time) {
    bar = { time: t, open: price, high: price, low: price, close: price, volume: size };
    state.candles.push(bar);
  } else {
    bar = last;
    bar.high = Math.max(bar.high, price); bar.low = Math.min(bar.low, price);
    bar.close = price; bar.volume += size;
  }
  mainSeries.update(mainLast());
  if (bar.volume) volumeSeries.update(volumeData([bar])[0]);
  if (!hover) renderLegend();
  renderTicker();
  scheduleIndicatorUpdate();
}

function startLive() {
  $("#live").hidden = false;
  if (state.market === "crypto") {
    connectWS();
    setConn(ws?.readyState === 1 ? "Live · Coinbase stream" : "Connecting…", ws?.readyState === 1 ? true : null);
    return;
  }
  setConn("Live · refreshing every 15 s", true);
  const id = loadId;
  pollTimer = setInterval(async () => {
    try {
      const res = await fetch(`/api/candles?market=${state.market}&symbol=${encodeURIComponent(state.symbol)}&tf=${state.tf}`);
      if (!res.ok || id !== loadId) return;
      const { candles } = await res.json();
      if (id !== loadId) return;
      const lastTime = state.candles.at(-1)?.time ?? 0;
      for (const raw of candles) {
        const c = { ...raw, time: toChartTime(raw.time) };
        if (c.time < lastTime) continue;
        if (c.time === lastTime) state.candles[state.candles.length - 1] = c; else state.candles.push(c);
        mainSeries.update(mainLast());
        if (c.volume) volumeSeries.update(volumeData([c])[0]);
      }
      alerts.check(state.market, state.symbol, state.candles.at(-1).close);
      renderTicker();
      updateIndicators();
      setConn("Live · refreshing every 15 s", true);
    } catch { setConn("Reconnecting…", false); }
  }, 15000);
}

/** Every crypto symbol we need live prices for: the chart, watchlist, open lists and alerts. */
function cryptoProducts() {
  const set = new Set(trackedItems().filter((w) => w.market === "crypto").map((w) => w.symbol));
  return [...set].slice(0, 60);
}

function connectWS() {
  const products = cryptoProducts();
  if (!products.length) return;
  if (ws && ws.readyState <= 1) {
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: "subscribe", product_ids: products, channels: ["ticker"] }));
    return;
  }
  ws = new WebSocket("wss://ws-feed.exchange.coinbase.com");
  ws.onopen = () => {
    ws.send(JSON.stringify({ type: "subscribe", product_ids: cryptoProducts(), channels: ["ticker"] }));
    if (state.market === "crypto") setConn("Live · Coinbase stream", true);
  };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type !== "ticker") return;
    const price = Number(m.price);
    if (state.market === "crypto" && m.product_id === state.symbol) applyTick(price, Number(m.last_size) || 0, Date.parse(m.time) / 1000);
    const q = state.quotes.get(keyOf("crypto", m.product_id));
    if (q) { q.price = price; q.change = price - q.prev; q.changePct = q.prev ? (q.change / q.prev) * 100 : 0; updateRows(q); }
    alerts.check("crypto", m.product_id, price);
  };
  ws.onclose = () => {
    ws = null;
    if (state.market === "crypto") setConn("Reconnecting…", false);
    clearTimeout(wsRetry);
    wsRetry = setTimeout(connectWS, 4000);
  };
}

// ---------- quotes for watchlist, lists and alerts ----------
function trackedItems() {
  const items = [...state.watchlist, { market: state.market, symbol: state.symbol }, ...alerts.watched()];
  for (const l of LISTS) if (state.openLists.has(l.id)) items.push(...l.items);
  return [...new Map(items.map((i) => [keyOf(i.market, i.symbol), i])).values()];
}

async function refreshQuotes() {
  const items = trackedItems();
  if (!items.length) return;
  try {
    const qs = items.map((w) => `${w.market}:${w.symbol}`).join(",");
    const { quotes } = await (await fetch(`/api/quotes?items=${encodeURIComponent(qs)}`)).json();
    for (const q of quotes) {
      if (q.error) continue;
      state.quotes.set(keyOf(q.market, q.symbol), q);
      updateRows(q);
      alerts.check(q.market, q.symbol, q.price);
    }
    renderTicker();
  } catch { /* try again later */ }
}

function updateRows(q) {
  const d = decimalsFor(q.market, q.price);
  const cls = q.change >= 0 ? "up" : "down";
  for (const li of $$(`li[data-key="${CSS.escape(keyOf(q.market, q.symbol))}"]`)) {
    const px = li.querySelector(".px");
    if (!px) continue;
    px.innerHTML = `${fmt(q.price, d)}<span class="chg ${cls}">${fmtPct(q.changePct)}</span>`;
  }
}

function rowEl(item, action) {
  const li = document.createElement("li");
  li.dataset.key = keyOf(item.market, item.symbol);
  li.classList.toggle("active", item.market === state.market && item.symbol === state.symbol);
  const q = state.quotes.get(li.dataset.key);
  li.innerHTML = `
    <span class="sym">${esc(displaySymbol(item.symbol))}<span class="sub">${esc(item.label || q?.name || item.market)}</span></span>
    <span class="px">—<span class="chg"></span></span>
    <button class="act" data-act="${action}" title="${action === "remove" ? "Remove from watchlist" : "Add to watchlist"}" aria-label="${action === "remove" ? "Remove" : "Add"} ${esc(displaySymbol(item.symbol))}">${action === "remove" ? "✕" : "＋"}</button>`;
  li.addEventListener("click", (e) => {
    const act = e.target.closest(".act")?.dataset.act;
    if (act === "remove") { state.watchlist = state.watchlist.filter((x) => keyOf(x.market, x.symbol) !== li.dataset.key); save(); renderWatchlist(); return; }
    if (act === "add") { addToWatchlist(item); return; }
    openSymbol(item.market, item.symbol);
  });
  return li;
}

function renderWatchlist() {
  $("#wl").replaceChildren(...state.watchlist.map((w) => rowEl(w, "remove")));
  for (const q of state.quotes.values()) updateRows(q);
}

function addToWatchlist(item) {
  if (state.watchlist.some((w) => w.market === item.market && w.symbol === item.symbol)) { toast(`${displaySymbol(item.symbol)} is already in your watchlist`); return; }
  state.watchlist.push({ market: item.market, symbol: item.symbol });
  save(); renderWatchlist(); refreshQuotes(); connectWS();
  toast(`Added ${displaySymbol(item.symbol)} to your watchlist`);
}

function renderLists() {
  $("#lists").replaceChildren(...LISTS.map((l) => {
    const det = document.createElement("details");
    det.className = "list-group";
    det.open = state.openLists.has(l.id);
    det.innerHTML = `<summary>${esc(l.name)} <span class="muted small">${l.items.length}</span><button class="pill small" data-addall>Add all</button></summary><ul class="rows"></ul>`;
    det.querySelector("ul").replaceChildren(...l.items.map((i) => rowEl(i, "add")));
    det.querySelector("[data-addall]").addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      const before = state.watchlist.length;
      for (const i of l.items) if (!state.watchlist.some((w) => w.market === i.market && w.symbol === i.symbol)) state.watchlist.push({ market: i.market, symbol: i.symbol });
      save(); renderWatchlist(); refreshQuotes(); connectWS();
      toast(`Added ${state.watchlist.length - before} symbols from ${l.name}`);
    });
    det.addEventListener("toggle", () => {
      if (det.open) state.openLists.add(l.id); else state.openLists.delete(l.id);
      save();
      if (det.open) { refreshQuotes(); connectWS(); }
    });
    return det;
  }));
  for (const q of state.quotes.values()) updateRows(q);
}

// ---------- alerts ----------
const alerts = createAlerts({ onChange: () => { renderAlerts(); refreshPriceLines(); } });

function renderAlerts() {
  const list = alerts.list();
  $("#alert-count").textContent = list.filter((a) => !a.triggered).length || "";
  $("#alert-sym").textContent = displaySymbol(state.symbol);
  $("#alert-price").step = String(10 ** -state.decimals);
  $("#alert-list").replaceChildren(...[...list].reverse().map((a) => {
    const li = document.createElement("li");
    const d = decimalsFor(a.market, a.price);
    li.className = a.triggered ? "fired" : "";
    li.innerHTML = `
      <span class="sym">${esc(displaySymbol(a.symbol))}<span class="sub">${a.dir} ${fmt(a.price, d)}</span></span>
      <span class="px state ${a.triggered ? "up" : "muted"}">${a.triggered ? `hit ${new Date(a.triggered).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}` : "armed"}</span>
      <span>${a.triggered ? `<button class="act" data-act="rearm" title="Re-arm" aria-label="Re-arm alert">↻</button>` : ""}<button class="act" data-act="del" title="Delete alert" aria-label="Delete alert">✕</button></span>`;
    li.addEventListener("click", (e) => {
      const act = e.target.closest(".act")?.dataset.act;
      if (act === "del") return alerts.remove(a.id);
      if (act === "rearm") return alerts.rearm(a.id);
      openSymbol(a.market, a.symbol);
    });
    return li;
  }));
  if (!list.length) $("#alert-list").innerHTML = `<li class="muted small" style="cursor:default">No alerts yet.</li>`;
}

async function addAlert(price) {
  const p = Number(Number(price).toFixed(state.decimals));
  await alerts.add(state.market, state.symbol, p);
  refreshQuotes(); connectWS();
}

$("#alert-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = Number($("#alert-price").value);
  if (!Number.isFinite(v) || v <= 0) return;
  addAlert(v);
  $("#alert-price").value = "";
});

// ---------- drawings ----------
const drawings = createDrawingLayer({
  chart, container: $("#chart"),
  getSeries: () => mainSeries,
  getCandles: () => state.candles,
  toChartTime, fromChartTime,
  getDecimals: () => state.decimals,
  colors: () => ({ ...C, fib: ["#94a3b8", "#f87171", "#fbbf24", "#34d399", "#22d3ee", "#60a5fa", "#a78bfa", "#f472b6"] }),
  onAlertPoint: (price) => addAlert(price),
  onToolChange: (tool) => $$("#tools [data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === tool)),
});
drawings.setTool("cursor");

$("#tools").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.tool) drawings.setTool(drawings.tool === b.dataset.tool ? "cursor" : b.dataset.tool);
  else if (b.id === "magnet") b.classList.toggle("on", drawings.toggleMagnet());
  else if (b.id === "clear-drawings") {
    const n = drawings.count();
    if (!n) return toast("No drawings on this symbol");
    if (confirm(`Delete all ${n} drawing${n > 1 ? "s" : ""} on ${displaySymbol(state.symbol)}?`)) drawings.clear();
  }
});
$("#magnet").classList.toggle("on", drawings.magnet);

// ---------- AI ----------
const ai = createAI({
  root: $("#tab-ai"),
  getChart: () => ({ market: state.market, symbol: state.symbol, tf: state.tf }),
  onLevels: (levels) => { state.aiLevels = levels; refreshPriceLines(); },
});

// ---------- controls ----------
$("#timeframes").innerHTML = TIMEFRAMES.map(([id, label]) => `<button data-tf="${id}">${label}</button>`).join("");

function highlightControls() {
  $$("#timeframes button").forEach((b) => b.classList.toggle("on", b.dataset.tf === state.tf));
  $$("#chart-types button").forEach((b) => b.classList.toggle("on", b.dataset.type === state.chartType));
}

$("#timeframes").addEventListener("click", (e) => {
  const tf = e.target.closest("button")?.dataset.tf;
  if (!tf || tf === state.tf) return;
  state.tf = tf;
  loadChart();
});

$("#chart-types").addEventListener("click", (e) => {
  const type = e.target.closest("button")?.dataset.type;
  if (!type || type === state.chartType) return;
  state.chartType = type;
  buildMain();
  rebuildIndicators(); // keep indicator lines above the price series
  drawings.redraw();
  highlightControls(); save();
});

$("#fit").addEventListener("click", () => {
  const n = state.candles.length;
  chart.priceScale("right").applyOptions({ autoScale: true });
  chart.timeScale().setVisibleLogicalRange({ from: Math.max(-4, n - 160), to: n + 8 });
});

function setTab(tab) {
  state.tab = tab;
  $$(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  $$(".tab-body").forEach((s) => { s.hidden = s.id !== `tab-${tab}`; });
  save();
}
$(".tabs").addEventListener("click", (e) => { const t = e.target.closest("button")?.dataset.tab; if (t) setTab(t); });
$("#ai-open").addEventListener("click", () => {
  setTab("ai");
  if (window.innerWidth <= 860) $(".side").scrollIntoView({ behavior: "smooth" });
  ai.focus();
});

$("#wl-add").addEventListener("click", () => addToWatchlist({ market: state.market, symbol: state.symbol }));

$("#theme").addEventListener("click", () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  applyTheme();
  buildMain();
  rebuildIndicators();
  if (state.candles.some((c) => c.volume > 0)) volumeSeries.setData(volumeData(state.candles));
  drawings.redraw();
  save();
});

createSearch({ input: $("#search"), list: $("#search-results"), onPick: (r) => openSymbol(r.market, r.symbol) });

// Keyboard shortcuts (ignored while typing)
const KEY_TOOLS = { t: "trend", r: "ray", h: "hline", b: "rect", f: "fib", m: "measure", a: "alert", e: "eraser" };
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "/") { e.preventDefault(); $("#search").focus(); }
  else if (e.key === "Escape") { drawings.cancel(); $("#ind-panel").hidden = true; }
  else if (KEY_TOOLS[e.key.toLowerCase()]) drawings.setTool(KEY_TOOLS[e.key.toLowerCase()]);
});

// Phones pause background tabs; catch up when the app comes back (and pick up changes made on other devices).
document.addEventListener("visibilitychange", async () => {
  if (document.hidden) return;
  if (!ws) connectWS();
  await initSync();
  state.watchlist = store.get("watchlist", state.watchlist);
  renderWatchlist();
  drawings.load(`draw:${keyOf(state.market, state.symbol)}`);
  refreshQuotes();
  if (state.market !== "crypto") loadChart({ fit: false });
});

const clock = () => { $("#sb-clock").textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" }); };
setInterval(clock, 1000);

// ---------- start ----------
applyTheme();
clock();
renderIndPanel();
setTab(state.tab);
renderWatchlist();
renderLists();
renderAlerts();
initPush();
loadChart();
refreshQuotes();
setInterval(refreshQuotes, 30000);
connectWS();
