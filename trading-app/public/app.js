// ChartDesk front end.
import { sma, ema, bollinger, rsi, macd } from "./indicators.js";

const LC = window.LightweightCharts;
const $ = (sel) => document.querySelector(sel);

// ---------- saved settings (localStorage can be unavailable; never let that break the app) ----------
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } },
};

const DEFAULT_WATCHLIST = [
  { market: "crypto", symbol: "BTC-USD" }, { market: "crypto", symbol: "ETH-USD" }, { market: "crypto", symbol: "SOL-USD" },
  { market: "stock", symbol: "AAPL" }, { market: "stock", symbol: "NVDA" }, { market: "stock", symbol: "TSLA" }, { market: "stock", symbol: "SPY" },
  { market: "forex", symbol: "EURUSD=X" }, { market: "forex", symbol: "GBPUSD=X" }, { market: "forex", symbol: "USDJPY=X" },
];
const TF_SECONDS = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "1d": 86400 };

const state = {
  market: store.get("market", "crypto"),
  symbol: store.get("symbol", "BTC-USD"),
  tf: store.get("tf", "1h"),
  indicators: new Set(store.get("indicators", ["ema50"])),
  watchlist: store.get("watchlist", DEFAULT_WATCHLIST),
  theme: store.get("theme", window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark"),
  candles: [],      // in chart time (see toChartTime)
  quotes: new Map(),
};
const save = () => {
  store.set("market", state.market); store.set("symbol", state.symbol); store.set("tf", state.tf);
  store.set("indicators", [...state.indicators]); store.set("watchlist", state.watchlist); store.set("theme", state.theme);
};

// ---------- helpers ----------
const displaySymbol = (s) => s.replace(/=X$/, "");
const keyOf = (market, symbol) => `${market}:${symbol}`;

function decimalsFor(market, price) {
  if (market === "forex") return price >= 20 ? 3 : 5;
  if (price >= 1) return 2;
  if (price >= 0.01) return 4;
  return 8;
}
const fmt = (v, d) => (v == null || Number.isNaN(v) ? "—" : Number(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }));
const fmtVol = (v) => (v >= 1e9 ? (v / 1e9).toFixed(2) + "B" : v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? (v / 1e3).toFixed(1) + "K" : v.toFixed(2));

// The chart library shows times in UTC. Shift intraday bars so the axis shows your local time.
// Daily bars stay as-is so the date label doesn't slip to the previous day.
const toChartTime = (t) => (state.tf === "1d" ? t : t - new Date(t * 1000).getTimezoneOffset() * 60);

function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

// ---------- chart ----------
const chart = LC.createChart($("#chart"), { autoSize: true });
const candleSeries = chart.addSeries(LC.CandlestickSeries, {});
const volumeSeries = chart.addSeries(LC.HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });

function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  const up = cssVar("--up"), down = cssVar("--down");
  chart.applyOptions({
    layout: { background: { type: "solid", color: cssVar("--bg") }, textColor: cssVar("--muted"),
              panes: { separatorColor: cssVar("--border") } },
    grid: { vertLines: { color: cssVar("--grid") }, horzLines: { color: cssVar("--grid") } },
    rightPriceScale: { borderColor: cssVar("--border") },
    timeScale: { borderColor: cssVar("--border"), timeVisible: state.tf !== "1d", secondsVisible: false, rightOffset: 6 },
    crosshair: { mode: LC.CrosshairMode.Normal },
  });
  candleSeries.applyOptions({ upColor: up, downColor: down, borderVisible: false, wickUpColor: up, wickDownColor: down });
  state.upColor = up; state.downColor = down;
  if (state.candles.length) volumeSeries.setData(volumeData(state.candles));
}

const volumeData = (candles) => candles.map((c) => ({
  time: c.time, value: c.volume,
  color: (c.close >= c.open ? state.upColor : state.downColor) + "66",
}));

// ---------- indicators ----------
// Each indicator owns some series; rebuilding removes and re-adds them (RSI/MACD get their own panes).
const IND = {
  sma20: { pane: false, build: () => [chart.addSeries(LC.LineSeries, line("#f5a623"))],
           data: (c, [s]) => s.setData(sma(c, 20)) },
  ema50: { pane: false, build: () => [chart.addSeries(LC.LineSeries, line("#4f8cff"))],
           data: (c, [s]) => s.setData(ema(c, 50)) },
  bb:    { pane: false, build: () => ["#9c6ade", "#9c6ade99", "#9c6ade"].map((col, i) => chart.addSeries(LC.LineSeries, line(col, i === 1 ? 2 : 0))),
           data: (c, [u, m, l]) => { const b = bollinger(c); u.setData(b.upper); m.setData(b.middle); l.setData(b.lower); } },
  rsi:   { pane: true, build: (p) => {
             const s = chart.addSeries(LC.LineSeries, { ...line("#c792ea"), title: "RSI 14" }, p);
             s.createPriceLine({ price: 70, color: "#ef535088", lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
             s.createPriceLine({ price: 30, color: "#26a69a88", lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
             return [s];
           },
           data: (c, [s]) => s.setData(rsi(c, 14)) },
  macd:  { pane: true, build: (p) => {
             // MACD is in price units, so tiny forex prices need more decimals than the default 2.
             const priceFormat = { type: "price", precision: state.decimals + 1, minMove: 10 ** -(state.decimals + 1) };
             return [
               chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat }, p),
               chart.addSeries(LC.LineSeries, { ...line("#4f8cff"), title: "MACD", priceFormat }, p),
               chart.addSeries(LC.LineSeries, { ...line("#f5a623"), title: "Signal", priceFormat }, p),
             ];
           },
           data: (c, [h, m, s]) => {
             const r = macd(c);
             h.setData(r.histogram.map((p) => ({ ...p, color: (p.value >= 0 ? state.upColor : state.downColor) + "99" })));
             m.setData(r.macd); s.setData(r.signal);
           } },
};
function line(color, lineStyle = 0) {
  return { color, lineWidth: 1.5, lineStyle, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
}

const activeSeries = new Map(); // indicator id -> series[]

function rebuildIndicators() {
  for (const list of activeSeries.values()) list.forEach((s) => chart.removeSeries(s));
  activeSeries.clear();
  while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);

  let paneIndex = 1;
  for (const id of Object.keys(IND)) {
    if (!state.indicators.has(id)) continue;
    const def = IND[id];
    activeSeries.set(id, def.build(def.pane ? paneIndex++ : 0));
  }
  chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? 3 : 1));
  updateIndicators();
}

function updateIndicators() {
  for (const [id, list] of activeSeries) IND[id].data(state.candles, list);
}

// Recomputing indicators on every live tick is wasteful; do it at most once a second.
let indTimer = null;
function scheduleIndicatorUpdate() {
  if (indTimer) return;
  indTimer = setTimeout(() => { indTimer = null; updateIndicators(); }, 1000);
}

// ---------- legend ----------
function renderLegend(bar) {
  $("#legend-symbol").textContent = displaySymbol(state.symbol);
  $("#legend-market").textContent = `${state.market} · ${state.tf === "1d" ? "1D" : state.tf}`;
  if (!bar) { $("#legend-ohlc").textContent = ""; return; }
  const d = state.decimals;
  const chg = bar.close - bar.open, pct = bar.open ? (chg / bar.open) * 100 : 0;
  const cls = chg >= 0 ? "up" : "down";
  $("#legend-ohlc").innerHTML =
    `O <b>${fmt(bar.open, d)}</b> H <b>${fmt(bar.high, d)}</b> L <b>${fmt(bar.low, d)}</b> C <b class="${cls}">${fmt(bar.close, d)}</b> ` +
    `<span class="${cls}">${chg >= 0 ? "+" : ""}${fmt(chg, d)} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)</span>` +
    (bar.volume ? ` · Vol <b>${fmtVol(bar.volume)}</b>` : "");
}

chart.subscribeCrosshairMove((param) => {
  const bar = param.time ? param.seriesData.get(candleSeries) : null;
  const full = bar && state.candles.find((c) => c.time === param.time);
  renderLegend(full || state.candles.at(-1));
});

// ---------- loading data ----------
let loadId = 0;
function showStatus(msg) { const el = $("#status"); el.hidden = !msg; el.textContent = msg || ""; }

async function loadChart() {
  const id = ++loadId;
  stopLive();
  showStatus("Loading…");
  renderLegend(null);
  highlightControls();
  try {
    const res = await fetch(`/api/candles?market=${state.market}&symbol=${encodeURIComponent(state.symbol)}&tf=${state.tf}`);
    const body = await res.json();
    if (id !== loadId) return; // a newer request superseded this one
    if (!res.ok) throw new Error(body.error || "Failed to load");
    state.symbol = body.symbol;
    state.candles = body.candles.map((c) => ({ ...c, time: toChartTime(c.time) }));
    const last = state.candles.at(-1);
    state.decimals = decimalsFor(state.market, last.close);
    candleSeries.applyOptions({ priceFormat: { type: "price", precision: state.decimals, minMove: 10 ** -state.decimals } });
    applyTheme();
    candleSeries.setData(state.candles);
    const hasVolume = state.candles.some((c) => c.volume > 0);
    volumeSeries.setData(hasVolume ? volumeData(state.candles) : []);
    rebuildIndicators();
    chart.timeScale().setVisibleLogicalRange({ from: state.candles.length - 150, to: state.candles.length + 6 });
    renderLegend(last);
    showStatus(null);
    save();
    renderWatchlist();
    startLive();
  } catch (e) {
    if (id === loadId) showStatus(`${e.message} — check the symbol and market.`);
  }
}

// ---------- live updates ----------
// Crypto: Coinbase websocket (tick by tick). Stocks/forex: poll the server every 15 s.
let ws = null, pollTimer = null, wsRetry = null;

function stopLive() {
  clearInterval(pollTimer); pollTimer = null;
  $("#live").hidden = true;
}

function applyTick(price, size, tsSec) {
  const step = TF_SECONDS[state.tf];
  const t = toChartTime(Math.floor(tsSec / step) * step);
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
  candleSeries.update(bar);
  if (bar.volume) volumeSeries.update(volumeData([bar])[0]);
  renderLegend(bar);
  scheduleIndicatorUpdate();
}

function startLive() {
  $("#live").hidden = false;
  if (state.market === "crypto") { connectWS(); return; }
  const id = loadId;
  pollTimer = setInterval(async () => {
    try {
      const res = await fetch(`/api/candles?market=${state.market}&symbol=${encodeURIComponent(state.symbol)}&tf=${state.tf}`);
      if (!res.ok || id !== loadId) return;
      const { candles } = await res.json();
      const lastTime = state.candles.at(-1)?.time ?? 0;
      for (const raw of candles) {
        const c = { ...raw, time: toChartTime(raw.time) };
        if (c.time < lastTime) continue;
        if (c.time === lastTime) state.candles[state.candles.length - 1] = c; else state.candles.push(c);
        candleSeries.update(c);
        if (c.volume) volumeSeries.update(volumeData([c])[0]);
      }
      renderLegend(state.candles.at(-1));
      updateIndicators();
    } catch { /* network blip; try again next tick */ }
  }, 15000);
}

// One websocket carries the charted crypto symbol plus every crypto symbol in the watchlist.
function cryptoProducts() {
  const set = new Set(state.watchlist.filter((w) => w.market === "crypto").map((w) => w.symbol));
  if (state.market === "crypto") set.add(state.symbol);
  return [...set];
}

function connectWS() {
  const products = cryptoProducts();
  if (!products.length) return;
  if (ws && ws.readyState <= 1) {
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: "subscribe", product_ids: products, channels: ["ticker"] }));
    return;
  }
  ws = new WebSocket("wss://ws-feed.exchange.coinbase.com");
  ws.onopen = () => ws.send(JSON.stringify({ type: "subscribe", product_ids: cryptoProducts(), channels: ["ticker"] }));
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type !== "ticker") return;
    const price = Number(m.price);
    if (state.market === "crypto" && m.product_id === state.symbol) {
      applyTick(price, Number(m.last_size) || 0, Date.parse(m.time) / 1000);
    }
    const q = state.quotes.get(keyOf("crypto", m.product_id));
    if (q) { q.price = price; q.change = price - q.prev; q.changePct = q.prev ? (q.change / q.prev) * 100 : 0; updateWatchRow(q); }
  };
  ws.onclose = () => { ws = null; clearTimeout(wsRetry); wsRetry = setTimeout(connectWS, 5000); };
}

// ---------- watchlist ----------
function renderWatchlist() {
  const ul = $("#wl");
  ul.replaceChildren(...state.watchlist.map((w) => {
    const li = document.createElement("li");
    li.dataset.key = keyOf(w.market, w.symbol);
    li.classList.toggle("active", w.market === state.market && w.symbol === state.symbol);
    li.innerHTML = `<span class="sym"></span><span class="px">—<span class="chg"></span></span><button class="rm" title="Remove">✕</button>`;
    li.querySelector(".sym").innerHTML = `${displaySymbol(w.symbol)}<span class="mkt">${w.market}</span>`;
    li.addEventListener("click", (e) => {
      if (e.target.closest(".rm")) {
        state.watchlist = state.watchlist.filter((x) => keyOf(x.market, x.symbol) !== li.dataset.key);
        save(); renderWatchlist(); return;
      }
      Object.assign(state, { market: w.market, symbol: w.symbol });
      $("#market").value = w.market;
      loadChart();
    });
    return li;
  }));
  for (const q of state.quotes.values()) updateWatchRow(q); // after the new rows are in the page
}

function updateWatchRow(q) {
  const li = document.querySelector(`#wl li[data-key="${CSS.escape(keyOf(q.market, q.symbol))}"]`);
  if (!li || q.price == null) return;
  const d = decimalsFor(q.market, q.price);
  const cls = q.change >= 0 ? "up" : "down";
  li.querySelector(".px").innerHTML =
    `${fmt(q.price, d)}<span class="chg ${cls}">${q.change >= 0 ? "+" : ""}${q.changePct.toFixed(2)}%</span>`;
}

async function refreshQuotes() {
  if (!state.watchlist.length) return;
  const items = state.watchlist.map((w) => `${w.market}:${w.symbol}`).join(",");
  try {
    const { quotes } = await (await fetch(`/api/quotes?items=${encodeURIComponent(items)}`)).json();
    for (const q of quotes) {
      if (q.error) continue;
      state.quotes.set(keyOf(q.market, q.symbol), q);
      updateWatchRow(q);
    }
  } catch { /* try again later */ }
}

// ---------- controls ----------
function highlightControls() {
  document.querySelectorAll("#timeframes button").forEach((b) => b.classList.toggle("on", b.dataset.tf === state.tf));
  document.querySelectorAll("#indicators button").forEach((b) => b.classList.toggle("on", state.indicators.has(b.dataset.ind)));
  $("#market").value = state.market;
}

$("#timeframes").addEventListener("click", (e) => {
  const tf = e.target.dataset?.tf;
  if (!tf || tf === state.tf) return;
  state.tf = tf;
  loadChart();
});

$("#indicators").addEventListener("click", (e) => {
  const id = e.target.dataset?.ind;
  if (!id) return;
  state.indicators.has(id) ? state.indicators.delete(id) : state.indicators.add(id);
  highlightControls(); rebuildIndicators(); save();
});

$("#search").addEventListener("submit", (e) => {
  e.preventDefault();
  const raw = $("#symbol").value.trim();
  if (!raw) return;
  state.market = $("#market").value;
  state.symbol = raw;
  $("#symbol").value = "";
  loadChart();
});

$("#wl-add").addEventListener("click", () => {
  if (state.watchlist.some((w) => w.market === state.market && w.symbol === state.symbol)) return;
  state.watchlist.push({ market: state.market, symbol: state.symbol });
  save(); renderWatchlist(); refreshQuotes(); if (state.market === "crypto") connectWS();
});

$("#theme").addEventListener("click", () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  applyTheme(); updateIndicators(); save();
});

// ---------- start ----------
applyTheme();
renderWatchlist();
loadChart();
refreshQuotes();
setInterval(refreshQuotes, 30000);
connectWS();
