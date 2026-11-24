# Instructions for coding agents (OpenCode etc.)

ChartDesk is a market-charting web app. Keep changes small and focused: one feature per task.

## Layout
- `server.js`: Node.js HTTP server. **No npm dependencies besides lightweight-charts**; use Node built-ins (`node:http`, global `fetch`).
  - `GET /api/candles?market=crypto|stock|forex&symbol=X&tf=1m|5m|15m|1h|4h|1d|1w|1M` → `{ market, symbol, tf, name, candles: [{time, open, high, low, close, volume}] }`, time in unix seconds, oldest first.
  - `GET /api/quotes?items=crypto:BTC-USD,stock:AAPL,forex:EURUSD=X` → `{ quotes: [{market, symbol, price, prev, change, changePct}] }`
  - `GET /api/search?q=apple` → `{ results: [{market, symbol, name, type, exchange}] }`
  - `GET /api/ai/models`, `POST /api/ai/chat` (streams NDJSON lines: `{t}` text, `{done}`, `{error}`) via local Ollama.
  - `GET/PUT/DELETE /api/sync[/key]`: synced settings (watchlist, ind, recentSymbols, draw:*). `public/util.js` `store` decides which keys sync.
  - `GET/POST /api/alerts`, `DELETE /api/alerts/:id`, `POST /api/alerts/:id/rearm`, `POST /api/alerts/check`: server-side alerts, checked every 15 s.
  - `GET /api/push/key`, `POST /api/push/subscribe|unsubscribe|test`: Web Push (see `lib/webpush.js`).
  - Data lives in `data/state.json` (git-ignored). Never commit `data/`.
  - Every symbol must pass `normalizeSymbol()` (regex-validated) before it goes into a URL.
- `public/` is plain ES modules, no build step, no framework. The chart library is the global `window.LightweightCharts` (v5 API: `chart.addSeries(LC.LineSeries, options, paneIndex)`).
  - `indicators.js`: pure functions, candles in → `[{ time, value }]` out. No DOM. The server imports it too.
  - `timeframes.js`: shared by server and browser. No DOM.
  - `app.js`: to add an indicator, write the math in `indicators.js`, then add an entry to the `IND` object (and a default in `IND_DEFAULTS`). The Indicators panel builds itself from `IND`.
  - `drawings.js`: drawing tools. Points are `{ t: unix seconds UTC, p: price }`. Add a tool by adding it to `TOOLS`, `drawShape()`, `hitTest()` and a button in `index.html`.
  - `lists.js`: ready-made symbol lists.
  - Intraday chart times are shifted by ONE fixed time-zone offset (see `toChartTime`); per-bar offsets break on daylight-saving changes.
  - `style.css`: colors are CSS variables on `:root` (dark) and `:root[data-theme="light"]`.

## Rules
- Run `node --check <file>` after editing JS files.
- Test the API with curl, e.g. `curl -s "http://127.0.0.1:3000/api/candles?market=stock&symbol=AAPL&tf=1h" | head -c 300`.
- After changing `server.js`, restart: `systemctl --user restart chartdesk`. Front-end changes only need a browser refresh.
- Never commit API keys. If a provider needs a key, read it from an environment variable.
- Don't copy another product's branding or name.
