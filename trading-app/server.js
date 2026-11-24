// ChartDesk server: serves the web app, proxies free market data and talks to the local AI.
//   Crypto         -> Coinbase Exchange public API (no key, real time)
//   Stocks / forex -> Yahoo Finance chart + search API (no key; stocks ~15 min delayed)
//   AI             -> local Ollama (http://127.0.0.1:11434)
// Uses only Node built-ins. Binds to localhost by default.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { TF_IDS, isIntraday, aggregate, decimalsFor, tfLabel } from "./public/timeframes.js";
import { sma, ema, rsi, macd, bollinger, stochastic, atr, vwap } from "./public/indicators.js";

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 3000);
const OLLAMA = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const DEFAULT_MODEL = process.env.CHARTDESK_MODEL || "qwen3.6:35b-a3b";
const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC = join(ROOT, "public");
const VENDOR_JS = join(ROOT, "node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js");
const UA = "Mozilla/5.0 (X11; Linux x86_64) ChartDesk/0.2";

const MARKETS = ["crypto", "stock", "forex"];
const SYMBOL_RE = /^[A-Z0-9^][A-Z0-9.=-]{0,19}$/; // blocks anything that could change the upstream URL

// How much history to load per timeframe.
// Coinbase: candle size in seconds (g) and how many 300-candle pages to fetch; bigger timeframes are built from smaller candles.
const COINBASE = {
  "1m": { g: 60, pages: 2 }, "5m": { g: 300, pages: 2 }, "15m": { g: 900, pages: 2 },
  "1h": { g: 3600, pages: 3 }, "4h": { g: 3600, pages: 5 }, "1d": { g: 86400, pages: 4 },
  "1w": { g: 86400, pages: 14 }, "1M": { g: 86400, pages: 14 },
};
// Yahoo: [interval, range]. 4h is built from 60m bars.
const YAHOO = {
  "1m": ["1m", "5d"], "5m": ["5m", "1mo"], "15m": ["15m", "1mo"], "1h": ["60m", "1y"], "4h": ["60m", "2y"],
  "1d": ["1d", "10y"], "1w": ["1wk", "20y"], "1M": ["1mo", "20y"],
};
// Yahoo stamps daily+ bars at the session open in the exchange's time zone (sometimes the evening
// before in UTC). Shifting by the zone offset plus 6 h puts every bar on its correct calendar day.
const DAY_FUDGE = 6 * 3600;

/** Turn what the user typed into the provider's symbol, e.g. "eurusd" -> "EURUSD=X", "btc" -> "BTC-USD". */
export function normalizeSymbol(market, raw) {
  let s = String(raw || "").trim().toUpperCase().replace(/\//g, "");
  if (market === "crypto" && s && !s.includes("-")) s = s.replace(/USDT?$/, "") + "-USD";
  if (market === "forex" && s && !s.endsWith("=X")) s += "=X";
  if (!SYMBOL_RE.test(s)) throw httpError(400, "Invalid symbol");
  return s;
}

// ---------- tiny in-memory cache (keeps us under free-API rate limits) ----------
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  if (cache.size > 3000) cache.delete(cache.keys().next().value);
  return v;
}

async function getJSON(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (res.status === 404 || res.status === 400) throw httpError(404, "Symbol not found");
  if (res.status === 429) throw httpError(503, "Data provider rate limit, try again in a moment");
  if (!res.ok) throw httpError(502, `Data provider returned ${res.status}`);
  return res.json();
}

// ---------- crypto (Coinbase) ----------
async function coinbaseCatalog() {
  return cached("cb:catalog", 6 * 3600e3, async () => {
    const [products, currencies] = await Promise.all([
      getJSON("https://api.exchange.coinbase.com/products"),
      getJSON("https://api.exchange.coinbase.com/currencies").catch(() => []),
    ]);
    const names = new Map(currencies.map((c) => [c.id, c.name]));
    return products
      .filter((p) => p.quote_currency === "USD" && p.status === "online" && !p.trading_disabled)
      .map((p) => ({ symbol: p.id, base: p.base_currency, name: names.get(p.base_currency) || p.base_currency }))
      .sort((a, b) => a.base.localeCompare(b.base));
  });
}

async function coinbaseCandles(symbol, tf) {
  const { g, pages } = COINBASE[tf];
  const span = 300 * g;
  const end = Math.floor(Date.now() / 1000 / g) * g + g; // include the bar in progress
  const rows = [];
  // Fetch newest pages first, 4 at a time. Older pages rarely change, so they're cached for hours.
  for (let i = 0; i < pages; i += 4) {
    const batch = await Promise.all(Array.from({ length: Math.min(4, pages - i) }, (_, j) => {
      const idx = i + j, s = end - (idx + 1) * span, e = end - idx * span;
      const url = `https://api.exchange.coinbase.com/products/${symbol}/candles?granularity=${g}` +
                  `&start=${new Date(s * 1000).toISOString()}&end=${new Date(e * 1000).toISOString()}`;
      return cached(`cb:${symbol}:${g}:${s}`, idx === 0 ? 4000 : 6 * 3600e3, () => getJSON(url));
    }));
    for (const page of batch) for (const [time, low, high, open, close, volume] of page) rows.push({ time, open, high, low, close, volume });
    if (batch.some((p) => p.length === 0)) break; // reached the coin's listing date
  }
  rows.sort((a, b) => a.time - b.time);
  const name = (await coinbaseCatalog().catch(() => [])).find((p) => p.symbol === symbol)?.name;
  return { candles: aggregate(rows, tf), name: name ? `${name}` : null };
}

// ---------- stocks / forex (Yahoo) ----------
async function yahooChart(symbol, interval, range) {
  const data = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
                             `?interval=${interval}&range=${range}&includePrePost=false`);
  const r = data?.chart?.result?.[0];
  if (!r) throw httpError(404, "Symbol not found");
  return r;
}

async function yahooCandles(symbol, tf) {
  const [interval, range] = YAHOO[tf];
  const r = await yahooChart(symbol, interval, range);
  const q = r.indicators?.quote?.[0] || {};
  const rows = [];
  (r.timestamp || []).forEach((time, i) => {
    const bar = { time, open: q.open?.[i], high: q.high?.[i], low: q.low?.[i], close: q.close?.[i], volume: q.volume?.[i] || 0 };
    if ([bar.open, bar.high, bar.low, bar.close].every((v) => v != null)) rows.push(bar); // Yahoo leaves gaps as null
  });
  const offset = isIntraday(tf) ? 0 : (r.meta?.gmtoffset || 0) + DAY_FUDGE;
  return { candles: aggregate(rows, tf, offset), name: r.meta?.shortName || r.meta?.longName || null };
}

async function getCandles(market, symbol, tf) {
  const ttl = tf === "1m" ? 4000 : isIntraday(tf) ? 12000 : 30000;
  return cached(`c:${market}:${symbol}:${tf}`, ttl, () =>
    market === "crypto" ? coinbaseCandles(symbol, tf) : yahooCandles(symbol, tf));
}

/** Last price and change vs. previous close (stocks/forex) or 24h open (crypto). */
async function getQuote(market, symbol) {
  return cached(`q:${market}:${symbol}`, 15000, async () => {
    if (market === "crypto") {
      const s = await getJSON(`https://api.exchange.coinbase.com/products/${symbol}/stats`);
      const last = Number(s.last), prev = Number(s.open);
      return { market, symbol, price: last, prev, change: last - prev, changePct: prev ? ((last - prev) / prev) * 100 : 0 };
    }
    const r = await yahooChart(symbol, "1d", "5d");
    const last = r.meta.regularMarketPrice;
    const prev = r.meta.chartPreviousClose ?? r.meta.previousClose;
    return { market, symbol, price: last, prev, change: last - prev, changePct: prev ? ((last - prev) / prev) * 100 : 0,
             name: r.meta.shortName || r.meta.longName || null };
  });
}

// ---------- symbol search ----------
const YAHOO_TYPES = { EQUITY: "Stock", ETF: "ETF", INDEX: "Index", FUTURE: "Futures", MUTUALFUND: "Fund", CURRENCY: "Forex" };

async function search(raw) {
  const q = String(raw || "").trim().slice(0, 40);
  if (!q) return [];
  const Q = q.toUpperCase().replace(/[/\s]/g, "");
  return cached(`s:${Q}`, 10 * 60e3, async () => {
    const [catalog, yahoo] = await Promise.all([
      coinbaseCatalog().catch(() => []),
      getJSON(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=12&newsCount=0&listsCount=0`)
        .catch(() => ({ quotes: [] })),
    ]);
    const lower = q.toLowerCase();
    const crypto = catalog
      .map((p) => ({ p, rank: p.base === Q || p.symbol === Q ? 0 : p.base.startsWith(Q) ? 1 : p.name.toLowerCase().startsWith(lower) ? 2 : p.name.toLowerCase().includes(lower) ? 3 : 9 }))
      .filter((x) => x.rank < 9)
      .sort((a, b) => a.rank - b.rank)
      .slice(0, 6)
      .map(({ p, rank }) => ({ market: "crypto", symbol: p.symbol, name: p.name, type: "Crypto", exchange: "Coinbase", rank }));
    const other = (yahoo.quotes || [])
      .filter((x) => YAHOO_TYPES[x.quoteType] && SYMBOL_RE.test(x.symbol || ""))
      .map((x) => ({
        market: x.quoteType === "CURRENCY" ? "forex" : "stock",
        symbol: x.symbol,
        name: x.shortname || x.longname || x.symbol,
        type: YAHOO_TYPES[x.quoteType],
        exchange: x.exchDisp || "",
        rank: x.symbol.replace(/=X$/, "") === Q ? 0 : 1,
      }));
    // Exact matches first (crypto before stocks on ties), then Yahoo's relevance order, then other coins.
    return [...crypto.filter((c) => c.rank === 0), ...other.filter((o) => o.rank === 0),
            ...other.filter((o) => o.rank !== 0), ...crypto.filter((c) => c.rank !== 0)]
      .slice(0, 14)
      .map(({ rank, ...r }) => r);
  });
}

// ---------- AI (local Ollama) ----------
async function aiModels() {
  return cached("ai:models", 60e3, async () => {
    const res = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw httpError(502, "Ollama is not responding");
    const { models } = await res.json();
    return models.map((m) => m.name).filter((n) => !/embed/i.test(n));
  });
}

const SYSTEM_PROMPT = `You are ChartDesk AI, a technical-analysis assistant built into a personal charting app.
The user is looking at the chart described below. Base your answers on this data; if something can't be
determined from it, say so briefly. Be concise and specific: use short markdown sections or bullets and
always give concrete price levels. Describe probabilities and scenarios, never certainties. Don't add
generic disclaimers (the app already shows one).
Whenever your answer mentions support or resistance, end it with ONE final line in exactly this format
(numbers only, up to 3 each, nearest first):
LEVELS: {"support":[...],"resistance":[...]}`;

async function buildChartContext(market, symbol, tf) {
  const { candles, name } = await getCandles(market, symbol, tf);
  if (candles.length < 30) throw httpError(400, "Not enough data for analysis");
  const last = candles.at(-1);
  const d = decimalsFor(market, last.close);
  const f = (v) => (v == null || !Number.isFinite(v) ? "n/a" : v.toFixed(d));
  const lv = (arr) => arr.at(-1)?.value;
  const when = (t) => new Date(t * 1000).toISOString().slice(0, isIntraday(tf) ? 16 : 10).replace("T", " ");
  const chg = (n) => {
    const ref = candles.at(-1 - n);
    return ref ? `${(((last.close - ref.close) / ref.close) * 100).toFixed(2)}%` : "n/a";
  };
  const hiBar = candles.reduce((a, c) => (c.high > a.high ? c : a));
  const loBar = candles.reduce((a, c) => (c.low < a.low ? c : a));
  const m = macd(candles), bb = bollinger(candles), st = stochastic(candles), at = lv(atr(candles));
  const volAvg = lv(sma(candles, 20, "volume"));
  const hasVol = candles.some((c) => c.volume > 0);
  const source = market === "crypto" ? "Coinbase, real time" : market === "stock" ? "Yahoo Finance, may be ~15 min delayed" : "Yahoo Finance";

  return [
    `Symbol: ${symbol}${name ? ` (${name})` : ""}, market: ${market}, data: ${source}`,
    `Timeframe: ${tfLabel(tf)} bars, times in UTC. Bars loaded: ${candles.length}, from ${when(candles[0].time)} to ${when(last.time)} (last bar may still be forming).`,
    `Last price: ${f(last.close)}. Change over last 1 / 10 / 50 bars: ${chg(1)} / ${chg(10)} / ${chg(50)}.`,
    `Loaded-range high ${f(hiBar.high)} (${when(hiBar.time)}), low ${f(loBar.low)} (${when(loBar.time)}).`,
    `Indicators (latest): SMA20 ${f(lv(sma(candles, 20)))}, SMA50 ${f(lv(sma(candles, 50)))}, SMA200 ${f(lv(sma(candles, 200)))}, ` +
      `EMA21 ${f(lv(ema(candles, 21)))}, RSI14 ${lv(rsi(candles))?.toFixed(1)}, ` +
      `MACD ${f(lv(m.macd))} / signal ${f(lv(m.signal))} / histogram ${f(lv(m.histogram))}, ` +
      `Bollinger(20,2) ${f(lv(bb.lower))}–${f(lv(bb.upper))}, Stochastic %K ${lv(st.k)?.toFixed(1)} %D ${lv(st.d)?.toFixed(1)}, ` +
      `ATR14 ${f(at)} (${((at / last.close) * 100).toFixed(2)}% of price)` +
      (hasVol && isIntraday(tf) ? `, session VWAP ${f(lv(vwap(candles)))}` : "") + ".",
    hasVol ? `Last bar volume ${Math.round(last.volume)} vs 20-bar average ${Math.round(volAvg)}.` : "No volume data for this market.",
    `Last 60 bars (time, open, high, low, close${hasVol ? ", volume" : ""}):`,
    ...candles.slice(-60).map((c) => `${when(c.time)},${f(c.open)},${f(c.high)},${f(c.low)},${f(c.close)}${hasVol ? `,${Math.round(c.volume)}` : ""}`),
  ].join("\n");
}

async function aiChat(req, res) {
  const body = await readJSON(req);
  const market = parseMarket(new URLSearchParams({ market: body.market || "" }));
  const tf = TF_IDS.includes(body.tf) ? body.tf : "1h";
  const symbol = normalizeSymbol(market, body.symbol);
  const history = (Array.isArray(body.messages) ? body.messages : []).slice(-16)
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }));
  if (!history.length || history.at(-1).role !== "user") throw httpError(400, "Send a question");

  const models = await aiModels();
  const model = models.includes(body.model) ? body.model : models.includes(DEFAULT_MODEL) ? DEFAULT_MODEL : models[0];
  if (!model) throw httpError(502, "No AI models installed in Ollama");
  const context = await buildChartContext(market, symbol, tf);

  const ac = new AbortController();
  res.on("close", () => ac.abort()); // stop generating if the browser goes away
  const upstream = await fetch(`${OLLAMA}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model, stream: true, think: false, options: { temperature: 0.4 },
      messages: [{ role: "system", content: `${SYSTEM_PROMPT}\n\n--- CHART DATA ---\n${context}` }, ...history],
    }),
    signal: ac.signal,
  });
  if (!upstream.ok) throw httpError(502, `AI error: ${(await upstream.text()).slice(0, 200)}`);

  res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
  const send = (obj) => res.write(JSON.stringify(obj) + "\n");
  send({ model });
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of upstream.body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const m = JSON.parse(line);
      if (m.error) send({ error: m.error });
      if (m.message?.content) send({ t: m.message.content });
      if (m.done) send({ done: true, tokens: m.eval_count, tps: m.eval_duration ? m.eval_count / (m.eval_duration / 1e9) : null });
    }
  }
  res.end();
}

// ---------- HTTP ----------
function httpError(status, message) { return Object.assign(new Error(message), { status }); }

function sendJSON(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function readJSON(req, limit = 128 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(httpError(413, "Request too large")); req.destroy(); } else chunks.push(c);
    });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { reject(httpError(400, "Bad JSON")); } });
    req.on("error", reject);
  });
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
               ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json",
               ".webmanifest": "application/manifest+json", ".png": "image/png" };

async function serveFile(res, file) {
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(body);
  } catch {
    sendJSON(res, 404, { error: "Not found" });
  }
}

function parseMarket(params) {
  const market = params.get("market");
  if (!MARKETS.includes(market)) throw httpError(400, "market must be crypto, stock or forex");
  return market;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  try {
    if (url.pathname === "/api/candles") {
      const market = parseMarket(url.searchParams);
      const tf = url.searchParams.get("tf") || "1h";
      if (!TF_IDS.includes(tf)) throw httpError(400, "Unknown timeframe");
      const symbol = normalizeSymbol(market, url.searchParams.get("symbol"));
      const { candles, name } = await getCandles(market, symbol, tf);
      if (!candles.length) throw httpError(404, "No data for this symbol");
      return sendJSON(res, 200, { market, symbol, tf, name, candles });
    }
    if (url.pathname === "/api/quotes") {
      // ?items=crypto:BTC-USD,stock:AAPL,forex:EURUSD=X
      const items = [...new Set((url.searchParams.get("items") || "").split(",").filter(Boolean))].slice(0, 80);
      const quotes = await Promise.all(items.map(async (item) => {
        const [market, raw] = item.split(":");
        try {
          if (!MARKETS.includes(market)) throw httpError(400, "bad market");
          return await getQuote(market, normalizeSymbol(market, raw));
        } catch (e) {
          return { market, symbol: raw, error: e.message };
        }
      }));
      return sendJSON(res, 200, { quotes });
    }
    if (url.pathname === "/api/search") return sendJSON(res, 200, { results: await search(url.searchParams.get("q")) });
    if (url.pathname === "/api/ai/models") {
      const models = await aiModels();
      return sendJSON(res, 200, { models, default: models.includes(DEFAULT_MODEL) ? DEFAULT_MODEL : models[0] || null });
    }
    if (url.pathname === "/api/ai/chat" && req.method === "POST") return await aiChat(req, res);
    if (url.pathname === "/vendor/lightweight-charts.js") return serveFile(res, VENDOR_JS);
    if (req.method !== "GET") throw httpError(405, "Method not allowed");

    const path = normalize(url.pathname === "/" ? "/index.html" : url.pathname);
    const file = join(PUBLIC, path);
    if (!file.startsWith(PUBLIC)) throw httpError(403, "Forbidden");
    return serveFile(res, file);
  } catch (e) {
    if (e.name === "AbortError") return res.end();
    const status = e.status || 500;
    if (status >= 500) console.error(req.url, e);
    const message = status >= 500 && !e.status ? "Server error" : e.message;
    if (res.headersSent) { res.write(JSON.stringify({ error: message }) + "\n"); return res.end(); }
    return sendJSON(res, status, { error: message });
  }
});

server.listen(PORT, HOST, () => console.log(`ChartDesk running at http://${HOST}:${PORT}`));
