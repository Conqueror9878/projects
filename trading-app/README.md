# ChartDesk

A personal market-charting web app for **crypto, stocks and forex**.

## Features

- **Any symbol**: search as you type across all Coinbase crypto pairs plus stocks, ETFs, indices, futures and forex. Ready-made lists: top crypto, big tech, ETFs & indices, forex majors, commodities
- **Charts**: candles, hollow candles, Heikin-Ashi, OHLC bars, line, area. Timeframes 1m, 5m, 15m, 1H, 4H, 1D, 1W, 1M (up to 20 years of history)
- **Indicators** (with adjustable settings): SMA ×2, EMA ×2, Bollinger Bands, VWAP, volume MA, RSI, MACD, Stochastic, ATR
- **Drawing tools**: trend line, ray, horizontal line, rectangle, Fibonacci retracement, measure, eraser, magnet snap. Saved per symbol
- **Price alerts that work with the app closed**: the server checks prices every 15 s and sends a push notification to your phone or desktop (Web Push, implemented with `node:crypto`, no third-party service). Optional webhook (e.g. n8n → Telegram/email)
- **Sync across devices**: watchlist, indicator settings, recent searches and drawings are stored on the server, so your PC and phone match
- **Installable app**: add to the iPhone/Android home screen (required on iPhone for notifications)
- **ChartDesk AI**: ask the local Ollama model about the chart on screen. It sees the latest bars and indicator values, writes an analysis, and draws its support/resistance levels on the chart
- **Live updates**: crypto tick-by-tick (Coinbase websocket); stocks and forex every 15 s
- Watchlist with live prices, futuristic dark theme plus a light theme, phone layout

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

## Notifications

1. Open the **Alerts** tab and tap **Enable notifications** (on iPhone, first add ChartDesk to the Home Screen with
   Share → Add to Home Screen, and open it from that icon).
2. Set alerts. When a price crosses, every enabled device gets a notification; tapping it opens that chart.

Settings (environment variables):

| Variable | Default | Purpose |
|---|---|---|
| `CHARTDESK_DATA` | `./data` | Where synced settings, alerts, push subscriptions and the VAPID key are stored (git-ignored) |
| `CHARTDESK_WEBHOOK_URL` | (off) | Also POST each alert as JSON here, e.g. an n8n webhook that forwards to Telegram or email |
| `CHARTDESK_PUSH_CONTACT` | `mailto:chartdesk@example.com` | Contact sent to push services (VAPID `sub`) |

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
public/push.js        enable/disable notifications on this device
public/sw.js          service worker: shows push notifications
lib/webpush.js        Web Push: VAPID signing + aes128gcm encryption (RFC 8291/8292)
lib/storage.js        JSON-file storage for sync, alerts and subscriptions
```

Charting by [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/) (Apache 2.0); the logo in the corner is its required attribution.

*For learning only. Not financial advice.*
