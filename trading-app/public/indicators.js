// Technical indicators. Pure functions: candles in, [{ time, value }] out.
// candles = [{ time, open, high, low, close, volume }], oldest first.

export function sma(candles, period) {
  const out = [];
  let sum = 0;
  candles.forEach((c, i) => {
    sum += c.close;
    if (i >= period) sum -= candles[i - period].close;
    if (i >= period - 1) out.push({ time: c.time, value: sum / period });
  });
  return out;
}

export function ema(candles, period, key = "close") {
  const out = [];
  const k = 2 / (period + 1);
  let prev;
  candles.forEach((c, i) => {
    const v = c[key];
    if (i < period - 1) return;
    if (prev === undefined) {
      // seed with the SMA of the first `period` values
      prev = candles.slice(0, period).reduce((s, x) => s + x[key], 0) / period;
    } else {
      prev = v * k + prev * (1 - k);
    }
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
    const value = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out.push({ time: candles[i].time, value });
  }
  return out;
}

export function macd(candles, fast = 12, slow = 26, signalPeriod = 9) {
  const fastE = new Map(ema(candles, fast).map((p) => [p.time, p.value]));
  const macdLine = ema(candles, slow)
    .map((p) => ({ time: p.time, value: fastE.get(p.time) - p.value }));
  const signal = ema(macdLine.map((p) => ({ time: p.time, close: p.value })), signalPeriod);
  const sig = new Map(signal.map((p) => [p.time, p.value]));
  const histogram = macdLine
    .filter((p) => sig.has(p.time))
    .map((p) => ({ time: p.time, value: p.value - sig.get(p.time) }));
  return { macd: macdLine, signal, histogram };
}
