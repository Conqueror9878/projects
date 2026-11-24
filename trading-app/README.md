# ChartDesk

A personal market-charting web app for **crypto, stocks and forex**.

![features](https://img.shields.io/badge/markets-crypto%20%7C%20stocks%20%7C%20forex-4f8cff)

## Features

- Candlestick charts with volume, zoom and pan, and a crosshair legend (OHLC and % change)
- Timeframes: 1m, 5m, 15m, 1h, 1D
- Indicators: SMA 20, EMA 50, Bollinger Bands, RSI 14 and MACD (RSI and MACD get their own panels)
- **Live updates**: crypto tick-by-tick over the Coinbase websocket; stocks and forex refresh every 15 s
- Watchlist with live prices and daily % change; add with ＋, remove with ✕
- Dark and light themes; your settings are remembered in the browser

## Run it

Requires Node.js 20 or newer.

```bash
cd trading-app
npm install
npm start          # → http://127.0.0.1:3000
```

Use `PORT=4000 npm start` to choose another port.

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
server.js            Node built-ins only: static files + /api/candles + /api/quotes
public/index.html    layout
public/app.js        chart, live updates, watchlist, controls
public/indicators.js pure indicator functions (candles in → points out)
public/style.css     theme variables (dark/light)
```

Charting by [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/) (Apache 2.0); the logo in the corner is its required attribution.

*For learning only. Not financial advice.*
