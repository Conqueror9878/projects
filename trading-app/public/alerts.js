// Price alerts: "tell me when X crosses a price". Checked on every price update while the app is open.
import { store, uid, toast, displaySymbol, keyOf, fmt } from "./util.js";
import { decimalsFor } from "./timeframes.js";

export function createAlerts({ onChange }) {
  let alerts = store.get("alerts", []);
  const save = () => { store.set("alerts", alerts); onChange?.(); };

  function requestPermission() {
    try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch { /* unsupported */ }
  }

  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.18].forEach((delay, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = i ? 1320 : 880;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
        g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + delay + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + 0.16);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + delay); o.stop(ctx.currentTime + delay + 0.17);
      });
    } catch { /* no audio */ }
  }

  function fire(a, price) {
    const d = decimalsFor(a.market, a.price);
    const msg = `${displaySymbol(a.symbol)} ${a.dir === "above" ? "rose above" : "fell below"} ${fmt(a.price, d)} (now ${fmt(price, d)})`;
    toast(`🔔 ${msg}`, "alert");
    beep();
    try { if (Notification.permission === "granted") new Notification("ChartDesk alert", { body: msg, tag: a.id }); } catch { /* unsupported */ }
  }

  return {
    list: () => alerts,
    forSymbol: (market, symbol) => alerts.filter((a) => a.market === market && a.symbol === symbol),
    /** Symbols that still have an armed alert (so the app keeps their prices updated). */
    watched: () => [...new Map(alerts.filter((a) => !a.triggered).map((a) => [keyOf(a.market, a.symbol), a])).values()],
    add(market, symbol, price, currentPrice) {
      const dir = currentPrice == null || price >= currentPrice ? "above" : "below";
      alerts.push({ id: uid(), market, symbol, price, dir, created: Date.now(), triggered: null });
      requestPermission();
      save();
      const d = decimalsFor(market, price);
      toast(`Alert set: ${displaySymbol(symbol)} ${dir} ${fmt(price, d)}`);
    },
    remove(id) { alerts = alerts.filter((a) => a.id !== id); save(); },
    rearm(id, currentPrice) {
      const a = alerts.find((x) => x.id === id);
      if (!a) return;
      a.triggered = null;
      if (currentPrice != null) a.dir = a.price >= currentPrice ? "above" : "below";
      save();
    },
    check(market, symbol, price) {
      if (price == null || Number.isNaN(price)) return;
      let changed = false;
      for (const a of alerts) {
        if (a.triggered || a.market !== market || a.symbol !== symbol) continue;
        if (a.dir === "above" ? price >= a.price : price <= a.price) {
          a.triggered = Date.now();
          changed = true;
          fire(a, price);
        }
      }
      if (changed) save();
    },
  };
}
