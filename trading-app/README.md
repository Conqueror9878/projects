# ChartDesk

A personal market-charting web app for **crypto, stocks and forex**.

## Features

- **Any symbol**: search as you type across all Coinbase crypto pairs plus stocks, ETFs, indices, futures and forex. Ready-made lists: top crypto, big tech, ETFs & indices, forex majors, commodities
- **Charts**: candles, hollow candles, Heikin-Ashi, OHLC bars, line, area. Timeframes 1m, 5m, 15m, 1H, 4H, 1D, 1W, 1M (up to 20 years of history)
- **Indicators** (with adjustable settings): SMA ×2, EMA ×2, Bollinger Bands, VWAP, volume MA, RSI, MACD, Stochastic, ATR
- **Drawing tools**: trend line, ray, horizontal line, rectangle, Fibonacci retracement, measure, eraser, magnet snap. Saved per symbol
- **Price alerts**: set from the Alerts tab or by clicking the chart with the bell tool; toast, sound and browser notification
- **ChartDesk AI**: ask the local Ollama model about the chart on screen. It sees the latest bars and indicator values, writes an analysis, and draws its support/resistance levels on the chart
- **Live updates**: crypto tick-by-tick (Coinbase websocket); stocks and forex every 15 s
- Watchlist with live prices, futuristic dark theme plus a light theme, works on phones (add to home screen)

Keyboard: `/` search · `T` trend · `R` ray · `H` horizontal · `B` rectangle · `F` fib · `M` measure · `A` alert · `E` eraser · `Esc` cancel

## Run it

Requires Node.js 20 or newer.

```bash
cd trading-app
npm install
npm start          # → http://127.0.0.1:3000
```

Use `PORT=4000 npm start` to choose another port. The AI features need [Ollama](https://ollama.com) running locally
(`OLLAMA_URL` and `CHARTDESK_MODEL` override the defaults `http://127.0.0.1:11434` and `qwen3.6:35b-a3b`).

## Symbols

| Market | Type | Examples |
|---|---|---|
| Crypto | coin, or coin-USD | `BTC`, `ETH-USD`, `SOL` |
| Stocks | ticker | `AAPL`, `NVDA`, `SPY`, `^GSPC` (S&P 500 index) |
| Forex  | pair | `EURUSD`, `USD/JPY`, `GBPUSD` |

## Data sources

| Market | Source | Notes |
|---|---|---|
| Crypto | Coinbase Exchange public API | Free, no key, real time |
| Stocks, forex | Yahoo Finance chart API | Free, no key, unofficial; stocks ~15 min delayed; personal use |

The server caches responses for 5–15 seconds so it stays within the free rate limits.
To switch to a keyed provider (Alpaca, Twelve Data, Polygon), add a function next to `yahooCandles()` in `server.js` that returns the same candle format.

## How it's built

```
server.js             Node built-ins only: static files, market data, search, AI proxy
public/index.html     layout + SVG icons
public/app.js         chart, series, indicators registry, live updates, watchlist, lists, alerts UI
public/drawings.js    drawing tools (canvas overlay)
public/ai.js          AI chat panel + tiny markdown renderer
public/alerts.js      price alerts
public/search.js      symbol search box
public/lists.js       ready-made symbol lists
public/indicators.js  pure indicator functions (also used by the server for the AI)
public/timeframes.js  timeframe/bar helpers shared by server and browser
public/style.css      theme tokens (dark/light) and layout
```

Charting by [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/) (Apache 2.0); the logo in the corner is its required attribution.

*For learning only. Not financial advice.*
