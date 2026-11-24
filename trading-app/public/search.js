// Symbol search box with suggestions (crypto, stocks, ETFs, indices, futures, forex).
import { store, esc, displaySymbol } from "./util.js";

export function createSearch({ input, list, onPick }) {
  let results = [], active = 0, timer = null, controller = null;

  const recent = () => store.get("recentSymbols", []);
  function remember(item) {
    const r = recent().filter((x) => !(x.market === item.market && x.symbol === item.symbol));
    store.set("recentSymbols", [{ market: item.market, symbol: item.symbol, name: item.name, type: item.type }, ...r].slice(0, 8));
  }

  function render(items, heading) {
    results = items;
    active = 0;
    if (!items.length) { list.hidden = true; return; }
    list.innerHTML = (heading ? `<li class="dd-head">${esc(heading)}</li>` : "") + items.map((r, i) => `
      <li class="dd-item${i === 0 ? " active" : ""}" data-i="${i}" role="option">
        <span class="badge ${esc(r.market)}">${esc(r.type || r.market)}</span>
        <span class="dd-sym">${esc(displaySymbol(r.symbol))}</span>
        <span class="dd-name">${esc(r.name || "")}</span>
        <span class="dd-ex">${esc(r.exchange || "")}</span>
      </li>`).join("");
    list.hidden = false;
  }

  function highlight(i) {
    const items = list.querySelectorAll(".dd-item");
    if (!items.length) return;
    active = (i + items.length) % items.length;
    items.forEach((el, j) => el.classList.toggle("active", j === active));
    items[active].scrollIntoView({ block: "nearest" });
  }

  function pick(item) {
    if (!item) return;
    remember(item);
    input.value = "";
    input.blur();
    list.hidden = true;
    onPick(item);
  }

  async function query(q) {
    controller?.abort();
    controller = new AbortController();
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
      const { results: r } = await res.json();
      if (input.value.trim() === q) render(r || []);
    } catch { /* aborted or offline */ }
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) { render(recent(), "Recent"); return; }
    timer = setTimeout(() => query(q), 180);
  });
  input.addEventListener("focus", () => { if (!input.value.trim()) render(recent(), "Recent"); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); highlight(active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); highlight(active - 1); }
    else if (e.key === "Escape") { list.hidden = true; input.blur(); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (results.length) pick(results[active]);
      else if (input.value.trim()) query(input.value.trim()).then(() => results.length && pick(results[0]));
    }
  });
  list.addEventListener("mousedown", (e) => {
    const li = e.target.closest(".dd-item");
    if (li) { e.preventDefault(); pick(results[Number(li.dataset.i)]); }
  });
  input.addEventListener("blur", () => setTimeout(() => { list.hidden = true; }, 120));

  return { remember };
}
