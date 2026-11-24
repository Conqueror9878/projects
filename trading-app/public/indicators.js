// Technical indicators. Pure functions: candles in, [{ time, value }] out.
// candles = [{ time, open, high, low, close, volume }], oldest first.

export function sma(candles, period, key = "close") {
  const out = [];
  let sum = 0;
  candles.forEach((c, i) => {
    sum += c[key];
    if (i >= period) sum -= candles[i - period][key];
    if (i >= period - 1) out.push({ time: c.time, value: sum / period });
  });
  return out;
}

export function ema(candles, period, key = "close") {
  const out = [];
  const k = 2 / (period + 1);
  let prev;
  candles.forEach((c, i) => {
    if (i < period - 1) return;
    prev = prev === undefined
      ? candles.slice(0, period).reduce((s, x) => s + x[key], 0) / period // seed with the SMA
      : c[key] * k + prev * (1 - k);
    out.push({ time: c.time, value: prev });
  });
  return out;
}

export function bollinger(candles, period = 20, mult = 2) {
  const upper = [], middle = [], lower = [];
  for (let i = period - 1; i < candles.length; i++) {
    const win = candles.slice(i - period + 1, i + 1).map((c) => c.close);
    const mean = win.reduce((s, v) => s + v, 0) / period;
    const sd = Math.sqrt(win.reduce((s, v) => s + (v - mean) ** 2, 0) / period);
    const time = candles[i].time;
    upper.push({ time, value: mean + mult * sd });
    middle.push({ time, value: mean });
    lower.push({ time, value: mean - mult * sd });
  }
  return { upper, middle, lower };
}

/** Wilder's RSI. */
export function rsi(candles, period = 14) {
  const out = [];
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = Math.max(diff, 0), loss = Math.max(-diff, 0);
    if (i <= period) {
      avgGain += gain / period;
      avgLoss += loss / period;
      if (i < period) continue;
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
    }
    out.push({ time: candles[i].time, value: avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss) });
  }
  return out;
}

export function macd(candles, fast = 12, slow = 26, signalPeriod = 9) {
  const fastE = new Map(ema(candles, fast).map((p) => [p.time, p.value]));
  const macdLine = ema(candles, slow)
    .filter((p) => fastE.has(p.time))
    .map((p) => ({ time: p.time, value: fastE.get(p.time) - p.value }));
  const signal = ema(macdLine.map((p) => ({ time: p.time, close: p.value })), signalPeriod);
  const sig = new Map(signal.map((p) => [p.time, p.value]));
  const histogram = macdLine
    .filter((p) => sig.has(p.time))
    .map((p) => ({ time: p.time, value: p.value - sig.get(p.time) }));
  return { macd: macdLine, signal, histogram };
}

/** Slow stochastic: %K smoothed over `smoothK` bars, %D = SMA of %K. */
export function stochastic(candles, period = 14, smoothK = 3, smoothD = 3) {
  const raw = [];
  for (let i = period - 1; i < candles.length; i++) {
    const win = candles.slice(i - period + 1, i + 1);
    const hh = Math.max(...win.map((c) => c.high)), ll = Math.min(...win.map((c) => c.low));
    raw.push({ time: candles[i].time, close: hh === ll ? 50 : ((candles[i].close - ll) / (hh - ll)) * 100 });
  }
  const k = sma(raw, smoothK);
  const d = sma(k.map((p) => ({ time: p.time, close: p.value })), smoothD);
  return { k, d };
}

/** Average True Range (Wilder). */
export function atr(candles, period = 14) {
  const out = [];
  let avg = 0;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], prevClose = candles[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    if (i <= period) {
      avg += tr / period;
      if (i < period) continue;
    } else {
      avg = (avg * (period - 1) + tr) / period;
    }
    out.push({ time: c.time, value: avg });
  }
  return out;
}

/** Volume-weighted average price, restarting every `session` seconds (a day by default). */
export function vwap(candles, session = 86400) {
  const out = [];
  let day = null, pv = 0, vol = 0;
  for (const c of candles) {
    const d = Math.floor(c.time / session);
    if (d !== day) { day = d; pv = 0; vol = 0; }
    pv += ((c.high + c.low + c.close) / 3) * c.volume;
    vol += c.volume;
    if (vol > 0) out.push({ time: c.time, value: pv / vol });
  }
  return out;
}

/** Heikin-Ashi candles (smoothed candles that make trends easier to see). */
export function heikinAshi(candles) {
  const out = [];
  for (const c of candles) {
    const prev = out.at(-1);
    const close = (c.open + c.high + c.low + c.close) / 4;
    const open = prev ? (prev.open + prev.close) / 2 : (c.open + c.close) / 2;
    out.push({ time: c.time, open, close, high: Math.max(c.high, open, close), low: Math.min(c.low, open, close) });
  }
  return out;
}
