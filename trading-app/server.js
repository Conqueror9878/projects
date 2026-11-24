// ChartDesk server: serves the web app and proxies free market data.
//   Crypto         -> Coinbase Exchange public API (no key, real time)
//   Stocks / forex -> Yahoo Finance chart API (no key; stocks ~15 min delayed)
// Uses only Node built-ins. Binds to localhost by default.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 3000);
const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC = join(ROOT, "public");
const VENDOR_JS = join(ROOT, "node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js");
const UA = "Mozilla/5.0 (X11; Linux x86_64) ChartDesk/0.1";

// ---------- timeframes ----------
const TIMEFRAMES = {
  "1m":  { coinbase: 60,    yahoo: ["1m", "5d"], step: 60 },
  "5m":  { coinbase: 300,   yahoo: ["5m", "1mo"], step: 300 },
  "15m": { coinbase: 900,   yahoo: ["15m", "1mo"], step: 900 },
  "1h":  { coinbase: 3600,  yahoo: ["60m", "6mo"], step: 3600 },
  "1d":  { coinbase: 86400, yahoo: ["1d", "5y"], step: 86400 },
};
const MARKETS = ["crypto", "stock", "forex"];
const SYMBOL_RE = /^[A-Z0-9^][A-Z0-9.=-]{0,19}$/; // blocks anything that could change the upstream URL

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
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return v;
}

async function getJSON(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
  if (res.status === 404 || res.status === 400) throw httpError(404, "Symbol not found");
  if (!res.ok) throw httpError(502, `Data provider returned ${res.status}`);
  return res.json();
}

// ---------- providers ----------
// Every provider returns candles as [{ time (unix sec), open, high, low, close, volume }], oldest first.
async function coinbaseCandles(symbol, tf) {
  const g = TIMEFRAMES[tf].coinbase;
  // Coinbase returns at most 300 candles per call; fetch two pages for ~600.
  const end = Math.floor(Date.now() / 1000);
  const pages = [[end - 300 * g, end], [end - 600 * g, end - 300 * g]];
  const results = await Promise.all(pages.map(([s, e]) =>
    getJSON(`https://api.exchange.coinbase.com/products/${symbol}/candles?granularity=${g}` +
            `&start=${new Date(s * 1000).toISOString()}&end=${new Date(e * 1000).toISOString()}`)));
  const byTime = new Map();
  for (const row of results.flat()) {
    const [time, low, high, open, close, volume] = row;
    byTime.set(time, { time, open, high, low, close, volume });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

async function yahooChart(symbol, interval, range) {
  const data = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
                             `?interval=${interval}&range=${range}&includePrePost=false`);
  const r = data?.chart?.result?.[0];
  if (!r) throw httpError(404, "Symbol not found");
  return r;
}

async function yahooCandles(symbol, tf) {
  const [interval, range] = TIMEFRAMES[tf].yahoo;
  const r = await yahooChart(symbol, interval, range);
  const q = r.indicators?.quote?.[0] || {};
  const { step } = TIMEFRAMES[tf];
  const gmtoffset = r.meta?.gmtoffset || 0;
  const out = [];
  (r.timestamp || []).forEach((ts, i) => {
    const [open, close] = [q.open?.[i], q.close?.[i]];
    let [high, low] = [q.high?.[i], q.low?.[i]];
    if ([open, high, low, close].some((v) => v == null)) return; // Yahoo leaves gaps as null
    // Yahoo's in-progress bar can be inconsistent (e.g. open above high); repair it.
    high = Math.max(open, high, low, close);
    low = Math.min(open, high, low, close);
    // Snap times to the bar boundary. Yahoo stamps the newest bar with "now", and daily bars
    // with the session open; daily bars become midnight UTC of the exchange's local date.
    const time = step === 86400
      ? Math.floor((ts + gmtoffset) / 86400) * 86400
      : Math.floor(ts / step) * step;
    const bar = { time, open, high, low, close, volume: q.volume?.[i] || 0 };
    const prev = out.at(-1);
    if (prev && prev.time === time) {           // the live bar falls inside the previous bar: merge
      prev.high = Math.max(prev.high, high); prev.low = Math.min(prev.low, low);
      prev.close = close; prev.volume += bar.volume;
    } else if (!prev || time > prev.time) {
      out.push(bar);
    }
  });
  return out;
}

async function getCandles(market, symbol, tf) {
  const ttl = tf === "1m" ? 5000 : 15000;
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

// ---------- HTTP ----------
function httpError(status, message) { return Object.assign(new Error(message), { status }); }

function sendJSON(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
               ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json" };

async function serveFile(res, file) {
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream" });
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
      if (!TIMEFRAMES[tf]) throw httpError(400, "Unknown timeframe");
      const symbol = normalizeSymbol(market, url.searchParams.get("symbol"));
      const candles = await getCandles(market, symbol, tf);
      if (!candles.length) throw httpError(404, "No data for this symbol");
      return sendJSON(res, 200, { market, symbol, tf, candles });
    }
    if (url.pathname === "/api/quotes") {
      // ?items=crypto:BTC-USD,stock:AAPL,forex:EURUSD=X
      const items = (url.searchParams.get("items") || "").split(",").filter(Boolean).slice(0, 40);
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
    if (url.pathname === "/vendor/lightweight-charts.js") return serveFile(res, VENDOR_JS);
    if (req.method !== "GET") throw httpError(405, "Method not allowed");

    const path = normalize(url.pathname === "/" ? "/index.html" : url.pathname);
    const file = join(PUBLIC, path);
    if (!file.startsWith(PUBLIC)) throw httpError(403, "Forbidden");
    return serveFile(res, file);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(req.url, e);
    return sendJSON(res, status, { error: status >= 500 && !e.status ? "Server error" : e.message });
  }
});

server.listen(PORT, HOST, () => console.log(`ChartDesk running at http://${HOST}:${PORT}`));
