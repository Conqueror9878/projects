// Timeframe helpers shared by the server and the browser.

export const TIMEFRAMES = [
  ["1m", "1m"], ["5m", "5m"], ["15m", "15m"], ["1h", "1H"], ["4h", "4H"],
  ["1d", "1D"], ["1w", "1W"], ["1M", "1M"],
];
export const TF_IDS = TIMEFRAMES.map(([id]) => id);
export const tfLabel = (tf) => (TIMEFRAMES.find(([id]) => id === tf) || [tf, tf])[1];

const STEP = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };
const WEEK = 604800, MONDAY_OFFSET = 345600; // the Unix epoch was a Thursday

export const isIntraday = (tf) => STEP[tf] !== undefined && STEP[tf] < 86400;
export const barSeconds = (tf) => STEP[tf] ?? (tf === "1w" ? WEEK : 2629800);

/** Start of the bar that contains unix time t: weeks start Monday, months on the 1st (UTC). */
export function bucketStart(tf, t) {
  if (STEP[tf]) return Math.floor(t / STEP[tf]) * STEP[tf];
  if (tf === "1w") return Math.floor((t - MONDAY_OFFSET) / WEEK) * WEEK + MONDAY_OFFSET;
  const d = new Date(t * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
}

/**
 * Merge sorted bars into `tf` bars. Also snaps odd timestamps to bar boundaries and repairs
 * inconsistent bars (e.g. open above high). `offset` shifts times before bucketing (time zones).
 */
export function aggregate(rows, tf, offset = 0) {
  const out = [];
  for (const r of rows) {
    const time = bucketStart(tf, r.time + offset);
    const high = Math.max(r.open, r.high, r.low, r.close);
    const low = Math.min(r.open, r.high, r.low, r.close);
    const prev = out.at(-1);
    if (prev && prev.time === time) {
      prev.high = Math.max(prev.high, high);
      prev.low = Math.min(prev.low, low);
      prev.close = r.close;
      prev.volume += r.volume || 0;
    } else if (!prev || time > prev.time) {
      out.push({ time, open: r.open, high, low, close: r.close, volume: r.volume || 0 });
    }
  }
  return out;
}

export function decimalsFor(market, price) {
  if (market === "forex") return price >= 20 ? 3 : 5;
  if (price >= 1) return 2;
  if (price >= 0.01) return 4;
  return 8;
}
