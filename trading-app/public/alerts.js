// Price alerts. They live on the server, which checks prices every 15 s even when no browser is open
// and sends push notifications. Open tabs also show a pop-up and play a sound.
import { store, toast, displaySymbol, keyOf, fmt } from "./util.js";
import { decimalsFor } from "./timeframes.js";

export function createAlerts({ onChange }) {
  let alerts = [];
  const announced = new Set();
  let loaded = false, checkTimer = null, lastCheck = 0;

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

  function announce(a) {
    const d = decimalsFor(a.market, a.price);
    toast(`🔔 ${displaySymbol(a.symbol)} ${a.dir === "above" ? "rose above" : "fell below"} ${fmt(a.price, d)}` +
          (a.triggerPrice ? ` (now ${fmt(a.triggerPrice, d)})` : ""), "alert");
    beep();
  }

  function apply(list) {
    alerts = list;
    for (const a of alerts) {
      if (!a.triggered || announced.has(a.id)) continue;
      announced.add(a.id);
      if (loaded) announce(a); // don't replay alerts that fired before this page was opened
    }
    loaded = true;
    onChange?.();
  }

  async function api(path, opts = {}) {
    const res = await fetch(`/api/alerts${path}`, { headers: { "Content-Type": "application/json" }, ...opts });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
    return body;
  }

  async function refresh() {
    try { apply((await api("")).alerts); } catch { /* offline; try again later */ }
  }

  // One-time move of alerts saved in this browser by the previous version.
  async function migrateLocal() {
    const old = store.local.get("alerts", null);
    if (!Array.isArray(old) || !old.length) return;
    for (const a of old.filter((x) => !x.triggered)) {
      await api("", { method: "POST", body: JSON.stringify({ market: a.market, symbol: a.symbol, price: a.price }) }).catch(() => {});
    }
    try { localStorage.removeItem("alerts"); } catch { /* ignore */ }
  }

  migrateLocal().finally(refresh);
  setInterval(refresh, 15000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });

  return {
    list: () => alerts,
    forSymbol: (market, symbol) => alerts.filter((a) => a.market === market && a.symbol === symbol),
    /** Symbols that still have an armed alert (so the app keeps their prices updated). */
    watched: () => [...new Map(alerts.filter((a) => !a.triggered).map((a) => [keyOf(a.market, a.symbol), a])).values()],
    async add(market, symbol, price) {
      try {
        const { alert } = await api("", { method: "POST", body: JSON.stringify({ market, symbol, price }) });
        toast(`Alert set: ${displaySymbol(symbol)} ${alert.dir} ${fmt(price, decimalsFor(market, price))}`);
        await refresh();
      } catch (e) { toast(`Couldn't set alert: ${e.message}`); }
    },
    async remove(id) { await api(`/${id}`, { method: "DELETE" }).catch(() => {}); refresh(); },
    async rearm(id) { await api(`/${id}/rearm`, { method: "POST" }).catch(() => {}); announced.delete(id); refresh(); },
    /** A live price crossed an alert in this tab: ask the server to check now instead of waiting up to 15 s. */
    check(market, symbol, price) {
      if (price == null) return;
      const hit = alerts.some((a) => !a.triggered && a.market === market && a.symbol === symbol &&
        (a.dir === "above" ? price >= a.price : price <= a.price));
      if (!hit || checkTimer) return;
      checkTimer = setTimeout(async () => {
        checkTimer = null;
        lastCheck = Date.now();
        try { apply((await api("/check", { method: "POST" })).alerts); } catch { /* ignore */ }
      }, Math.max(0, 5000 - (Date.now() - lastCheck)));
    },
    refresh,
  };
}
