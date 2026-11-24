// Small shared helpers for the front end.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// Settings storage. Most keys are per device (localStorage). "Synced" keys (watchlist, indicator settings,
// recent searches, drawings) are also saved on the server so your PC and phone share them.
// localStorage can be unavailable (private mode, blocked storage); never let that break the app.
const isSynced = (k) => k === "watchlist" || k === "ind" || k === "recentSymbols" || k.startsWith("draw:");
let remote = null;            // server copy of synced keys, or null if the server couldn't be reached
const pending = new Map();    // key -> debounce timer

const local = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } },
};

function pushKey(key) {
  clearTimeout(pending.get(key));
  pending.set(key, setTimeout(() => {
    pending.delete(key);
    fetch(`/api/sync/${encodeURIComponent(key)}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: remote[key] }),
    }).catch(() => { /* offline; localStorage still has it and it's re-sent on next start */ });
  }, 400));
}

/** Load synced settings from the server. Uploads anything this device has that the server doesn't. */
export async function initSync() {
  try {
    const res = await fetch("/api/sync", { signal: AbortSignal.timeout(5000) });
    remote = (await res.json()).kv || {};
    let keys = [];
    try { keys = Object.keys(localStorage); } catch { /* no storage */ }
    for (const k of keys) {
      if (isSynced(k) && !(k in remote)) { remote[k] = local.get(k, null); pushKey(k); }
    }
    for (const [k, v] of Object.entries(remote)) local.set(k, v); // keep an offline copy
  } catch {
    remote = null;
  }
}

export const store = {
  // Always hand out and keep copies: if callers mutated the cached object in place, a later set()
  // would see "no change" and never upload it.
  get(key, fallback) {
    if (remote && isSynced(key) && key in remote) return remote[key] == null ? fallback : structuredClone(remote[key]);
    return local.get(key, fallback);
  },
  set(key, value) {
    local.set(key, value);
    if (remote && isSynced(key) && JSON.stringify(remote[key]) !== JSON.stringify(value)) { remote[key] = structuredClone(value); pushKey(key); }
  },
  local,
};

export const keyOf = (market, symbol) => `${market}:${symbol}`;
export const displaySymbol = (s) => String(s).replace(/=X$/, "");

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const fmt = (v, d) => (v == null || Number.isNaN(v) ? "—"
  : Number(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }));

export const fmtVol = (v) => (v >= 1e9 ? (v / 1e9).toFixed(2) + "B" : v >= 1e6 ? (v / 1e6).toFixed(2) + "M"
  : v >= 1e3 ? (v / 1e3).toFixed(1) + "K" : Number(v).toFixed(2));

export const fmtPct = (p) => (p == null || Number.isNaN(p) ? "" : `${p >= 0 ? "+" : ""}${p.toFixed(2)}%`);

export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const uid = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function toast(message, kind = "info") {
  let box = $("#toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.append(box); }
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = message;
  box.append(el);
  setTimeout(() => el.classList.add("out"), 5000);
  setTimeout(() => el.remove(), 5600);
}
