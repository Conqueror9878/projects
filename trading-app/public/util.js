// Small shared helpers for the front end.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// localStorage can be unavailable (private mode, blocked storage); never let that break the app.
export const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } },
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
