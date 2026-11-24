# Instructions for coding agents (OpenCode etc.)

ChartDesk is a small market-charting app. Keep changes small and focused: one feature per task.

## Layout
- `server.js`: Node.js HTTP server. **No npm dependencies besides lightweight-charts**; use Node built-ins (`node:http`, global `fetch`).
  - `GET /api/candles?market=crypto|stock|forex&symbol=X&tf=1m|5m|15m|1h|1d` → `{ market, symbol, tf, candles: [{time, open, high, low, close, volume}] }`, time in unix seconds, oldest first.
  - `GET /api/quotes?items=crypto:BTC-USD,stock:AAPL,forex:EURUSD=X` → `{ quotes: [{market, symbol, price, prev, change, changePct}] }`
  - Every symbol must pass `normalizeSymbol()` (regex-validated) before it goes into a URL.
- `public/indicators.js`: pure functions. Input: candles. Output: `[{ time, value }]`. No DOM code here.
- `public/app.js`: front end (plain ES modules, no build step, no framework).
  - The chart library is loaded globally as `window.LightweightCharts` (v5 API: `chart.addSeries(LC.LineSeries, options, paneIndex)`).
  - To add an indicator: write the math in `indicators.js`, add an entry to the `IND` object in `app.js`, and add a button with `data-ind="<id>"` in `index.html`.
- `public/style.css`: colors are CSS variables on `:root` (dark) and `:root[data-theme="light"]`.

## Rules
- Run `node --check <file>` after editing JS files.
- Test the API with curl, e.g. `curl -s "http://127.0.0.1:3000/api/candles?market=stock&symbol=AAPL&tf=1h" | head -c 300`.
- Restart the server after changing `server.js`.
- Never commit API keys. If a provider needs a key, read it from an environment variable.
- Don't copy another product's branding or name.
