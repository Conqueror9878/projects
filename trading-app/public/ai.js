// "ChartDesk AI" panel: chat with the local Ollama model about the chart on screen.
// The server attaches the live chart data (bars + indicators) to every question.
import { $, esc, store, displaySymbol } from "./util.js";
import { tfLabel } from "./timeframes.js";

const ANALYZE_PROMPT = "Give me a full technical analysis of this chart: overall trend, momentum (RSI, MACD, stochastic), " +
  "volatility, the key support and resistance levels, and a bullish and a bearish scenario with the price levels that would trigger each.";

const QUICK = [
  ["Key levels", "What are the most important support and resistance levels right now, and why?"],
  ["Trend", "Summarize the trend on this timeframe in 3 bullets."],
  ["Momentum", "What do RSI, MACD and the stochastic say about momentum? Any divergence?"],
  ["Risk", "If I were considering a trade here, where would a sensible stop-loss go and what's the main risk?"],
  ["Explain", "Explain what this chart is showing in simple terms for a beginner."],
];

/** Minimal, safe markdown: escape first, then format headings, lists, bold, italics and code. */
export function renderMarkdown(src) {
  const inline = (s) => s
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  const out = [];
  let list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of esc(src).split("\n")) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^\s*#{1,4}\s+(.*)/))) { closeList(); out.push(`<h4>${inline(m[1])}</h4>`); }
    else if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (/^\s*(---|\*\*\*)\s*$/.test(line)) { closeList(); out.push("<hr>"); }
    else if (!line.trim()) { closeList(); }
    else { closeList(); out.push(`<p>${inline(line)}</p>`); }
  }
  closeList();
  return out.join("");
}

const LEVELS_RE = /\n?\s*LEVELS:\s*(\{[\s\S]*?\})\s*$/;
const stripLevels = (text) => text.replace(/\n?\s*LEVELS:[\s\S]*$/, "").trimEnd();
function parseLevels(text) {
  const m = text.match(LEVELS_RE);
  if (!m) return null;
  try {
    const j = JSON.parse(m[1]);
    const nums = (a) => (Array.isArray(a) ? a.map(Number).filter(Number.isFinite).slice(0, 3) : []);
    return { support: nums(j.support), resistance: nums(j.resistance) };
  } catch { return null; }
}

export function createAI({ root, getChart, onLevels }) {
  root.innerHTML = `
    <div class="ai-head">
      <div class="ai-title"><span class="ai-orb"></span><div><strong>ChartDesk AI</strong><small id="ai-sub">Local model · private</small></div></div>
      <select id="ai-model" title="AI model" aria-label="AI model"></select>
    </div>
    <button id="ai-analyze" class="btn-glow"><svg viewBox="0 0 24 24" width="16" height="16"><path fill="currentColor" d="M12 2l1.9 5.6L19.5 9.5 13.9 11.4 12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9z"/></svg>Analyze this chart</button>
    <div class="ai-chips">${QUICK.map(([l], i) => `<button class="chip" data-q="${i}">${l}</button>`).join("")}</div>
    <div id="ai-log" class="ai-log" aria-live="polite"></div>
    <form id="ai-form" class="ai-form">
      <textarea id="ai-input" rows="2" placeholder="Ask about this chart…" aria-label="Ask the AI"></textarea>
      <button type="submit" id="ai-send" class="btn-send" title="Send (Enter)">➤</button>
    </form>
    <div class="ai-foot"><button id="ai-clear" class="link">Clear chat</button><button id="ai-clear-levels" class="link">Remove AI levels</button><span>Educational only, not financial advice.</span></div>`;

  const log = $("#ai-log", root), input = $("#ai-input", root), modelSel = $("#ai-model", root);
  let history = [];          // [{ role, content, display? }]
  let controller = null;

  async function loadModels() {
    try {
      const { models, default: def } = await (await fetch("/api/ai/models")).json();
      const saved = store.get("aiModel", null);
      modelSel.innerHTML = models.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join("");
      modelSel.value = models.includes(saved) ? saved : def;
    } catch {
      modelSel.innerHTML = "<option>AI offline</option>";
    }
  }
  modelSel.addEventListener("change", () => store.set("aiModel", modelSel.value));

  function intro() {
    const c = getChart();
    log.innerHTML = `<div class="ai-empty">
      <div class="ai-orb big"></div>
      <p>Ask anything about <strong>${esc(displaySymbol(c.symbol))}</strong> on the <strong>${esc(tfLabel(c.tf))}</strong> chart.</p>
      <p class="muted">The AI sees the latest bars and indicator values. It runs on your own PC, so nothing leaves your machine.</p></div>`;
  }

  function bubble(role, html) {
    log.querySelector(".ai-empty")?.remove();
    const el = document.createElement("div");
    el.className = `msg ${role}`;
    el.innerHTML = html;
    log.append(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  function setBusy(busy) {
    root.classList.toggle("busy", busy);
    $("#ai-send", root).textContent = busy ? "■" : "➤";
    $("#ai-send", root).title = busy ? "Stop" : "Send (Enter)";
    $("#ai-analyze", root).disabled = busy;
  }

  async function ask(content, display) {
    if (controller) return;
    const c = getChart();
    history.push({ role: "user", content, display });
    bubble("user", esc(display || content));
    const out = bubble("assistant", `<div class="typing"><span></span><span></span><span></span></div>`);
    let text = "", frame = 0, meta = null;
    const paint = () => { frame = 0; out.innerHTML = renderMarkdown(stripLevels(text)) + `<span class="caret"></span>`; log.scrollTop = log.scrollHeight; };
    controller = new AbortController();
    setBusy(true);
    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ market: c.market, symbol: c.symbol, tf: c.tf, model: modelSel.value,
                               messages: history.map(({ role, content: t }) => ({ role, content: t })) }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `AI error ${res.status}`);
      const reader = res.body.getReader(), decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          const m = JSON.parse(line);
          if (m.error) throw new Error(m.error);
          if (m.t) { text += m.t; if (!frame) frame = requestAnimationFrame(paint); }
          if (m.done) meta = m;
        }
      }
    } catch (e) {
      if (e.name !== "AbortError") text += `${text ? "\n\n" : ""}⚠️ ${e.message}`;
    } finally {
      cancelAnimationFrame(frame);
      controller = null;
      setBusy(false);
    }
    const levels = parseLevels(text);
    out.innerHTML = renderMarkdown(stripLevels(text) || "(stopped)");
    if (levels && (levels.support.length || levels.resistance.length)) {
      onLevels(levels);
      out.insertAdjacentHTML("beforeend", `<div class="ai-levels">Drew ${levels.support.length} support and ${levels.resistance.length} resistance levels on the chart.</div>`);
    }
    if (meta?.tps) out.insertAdjacentHTML("beforeend", `<div class="ai-meta">${esc(modelSel.value)} · ${meta.tokens} tokens · ${meta.tps.toFixed(0)} tok/s</div>`);
    history.push({ role: "assistant", content: text });
    log.scrollTop = log.scrollHeight;
  }

  $("#ai-analyze", root).addEventListener("click", () => {
    const c = getChart();
    ask(ANALYZE_PROMPT, `Analyze ${displaySymbol(c.symbol)} · ${tfLabel(c.tf)}`);
  });
  root.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => ask(QUICK[b.dataset.q][1], QUICK[b.dataset.q][0])));
  $("#ai-form", root).addEventListener("submit", (e) => {
    e.preventDefault();
    if (controller) { controller.abort(); return; }
    const q = input.value.trim();
    if (!q) return;
    input.value = "";
    ask(q);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#ai-form", root).requestSubmit(); }
  });
  $("#ai-clear", root).addEventListener("click", () => { controller?.abort(); history = []; intro(); });
  $("#ai-clear-levels", root).addEventListener("click", () => onLevels(null));

  loadModels();
  intro();

  return {
    /** Called when the symbol or timeframe changes: start a fresh conversation about the new chart. */
    reset() { controller?.abort(); history = []; intro(); },
    analyze() { $("#ai-analyze", root).click(); },
    focus() { input.focus(); },
  };
}
