// India Bazaar Franchise: small, dependency-free interactions.
// Everything here is progressive: the site works and reads fine without JavaScript.

// Where the contact form sends inquiries. Leave empty to fall back to opening an email
// to the franchise team. Works with any service that accepts a JSON POST
// (Formspree, Basin, a WordPress endpoint, an n8n webhook, ...).
const FORM_ENDPOINT = "";
const FORM_EMAIL = "support@indiabazaarfranchise.com";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
document.documentElement.classList.add("js");

/* Header: solid once you scroll */
const header = $("[data-header]");
const onScroll = () => header?.classList.toggle("scrolled", scrollY > 24);
addEventListener("scroll", onScroll, { passive: true });
onScroll();

/* Mobile menu */
const menuBtn = $("[data-menu]");
const setMenu = (open) => {
  document.body.classList.toggle("menu-open", open);
  menuBtn?.setAttribute("aria-expanded", String(open));
};
menuBtn?.addEventListener("click", () => setMenu(!document.body.classList.contains("menu-open")));
$$("#main-nav a").forEach((a) => a.addEventListener("click", () => setMenu(false)));
addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });
matchMedia("(min-width: 1281px)").addEventListener("change", (e) => e.matches && setMenu(false));

/* Footer year */
$$("[data-year]").forEach((el) => (el.textContent = new Date().getFullYear()));

/* Scroll reveal + count-up numbers */
const countUp = (el) => {
  const target = Number(el.dataset.count);
  const prefix = el.dataset.prefix ?? "", suffix = el.dataset.suffix ?? "";
  const fmt = (n) => prefix + Math.round(n).toLocaleString("en-US") + suffix;
  if (reduceMotion) { el.textContent = fmt(target); return; }
  const start = performance.now(), dur = 1400;
  const tick = (now) => {
    const p = Math.min(1, (now - start) / dur);
    el.textContent = fmt(target * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
if ("IntersectionObserver" in window) {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add("in");
      $$("[data-count]", e.target).forEach(countUp);
      if (e.target.matches("[data-count]")) countUp(e.target);
      io.unobserve(e.target);
    }
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.12 });
  $$(".reveal, .timeline-item").forEach((el) => io.observe(el));
} else {
  $$(".reveal").forEach((el) => el.classList.add("in"));
}

/* Hero: rotating headline word + video play/pause */
const swap = $(".swap");
if (swap) {
  const lines = $$(".swap-line", swap);
  // Wrap each word so it can animate in on its own (keeps the inner <span class="accent">)
  lines.forEach((line) => {
    let i = 0;
    const wrap = (node) => {
      for (const n of [...node.childNodes]) {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          n.textContent.split(/([ \t\n]+)/).forEach((part) => {
            if (!part) return;
            if (/^[ \t\n]+$/.test(part)) { frag.append(" "); return; }
            const w = document.createElement("span");
            w.className = "w"; w.textContent = part; w.style.setProperty("--i", i++);
            frag.append(w);
          });
          n.replaceWith(frag);
        } else if (n.nodeType === 1) {
          if (n.classList.contains("accent")) { n.classList.add("w"); n.style.setProperty("--i", i++); }
          else wrap(n);
        }
      }
    };
    wrap(line);
  });
  if (!reduceMotion) {
    let at = 0;
    const hold = [5200, 3600]; // how long each line stays: main line longer, tagline shorter
    const next = () => {
      setTimeout(() => {
        if (!document.hidden) {
          lines[at].classList.remove("on");
          at = (at + 1) % lines.length;
          lines[at].classList.add("on");
        }
        next();
      }, hold[at] ?? 4000);
    };
    next();
  }
}
const video = $(".hero-media video");
const vBtn = $(".video-toggle");
if (video) {
  if (reduceMotion) { video.removeAttribute("autoplay"); video.pause(); vBtn?.setAttribute("aria-pressed", "true"); }
  vBtn?.addEventListener("click", () => {
    const paused = vBtn.getAttribute("aria-pressed") === "true";
    paused ? video.play() : video.pause();
    vBtn.setAttribute("aria-pressed", String(!paused));
    vBtn.setAttribute("aria-label", paused ? "Pause background video" : "Play background video");
  });
  // Don't burn battery decoding video nobody can see
  new IntersectionObserver(([e]) => {
    if (vBtn?.getAttribute("aria-pressed") === "true") return;
    e.isIntersecting ? video.play().catch(() => {}) : video.pause();
  }).observe(video);
}

/* Marquee: duplicate the track once so it loops seamlessly */
$$(".marquee-track").forEach((t) => {
  $$(":scope > *", t).forEach((n) => { const c = n.cloneNode(true); c.setAttribute("aria-hidden", "true"); t.append(c); });
});

/* FAQ: category tabs + live search with highlighting */
const faqRoot = $("[data-faq]");
if (faqRoot) {
  const items = $$(".faq", faqRoot);
  const tabs = $$(".tabs button", faqRoot);
  const input = $("input[type=search]", faqRoot);
  const empty = $(".faq-empty", faqRoot);
  items.forEach((d) => { d.dataset.q = $("summary", d).textContent; d.dataset.a = $(".answer", d).innerHTML; });
  let cat = "all";
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const mark = (html, re) => html.replace(/(<[^>]+>)|([^<]+)/g, (m, tag, text) => tag ?? text.replace(re, "<mark>$&</mark>"));
  const apply = () => {
    const q = input.value.trim();
    const re = q ? new RegExp(escapeRe(q), "gi") : null;
    let shown = 0;
    for (const d of items) {
      const hit = !re || re.test(d.dataset.q + " " + d.dataset.a.replace(/<[^>]+>/g, ""));
      if (re) re.lastIndex = 0;
      const ok = hit && (cat === "all" || d.dataset.cat === cat);
      d.hidden = !ok;
      if (ok) shown++;
      $("summary", d).innerHTML = re ? mark(d.dataset.q, re) : d.dataset.q;
      $(".answer", d).innerHTML = re ? mark(d.dataset.a, re) : d.dataset.a;
      if (re && ok) d.open = true;
    }
    empty.hidden = shown > 0;
  };
  tabs.forEach((b) => b.addEventListener("click", () => {
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t === b)));
    cat = b.dataset.cat;
    apply();
  }));
  input.addEventListener("input", apply);
  // Only one answer open at a time (unless searching)
  items.forEach((d) => d.addEventListener("toggle", () => {
    if (d.open && !input.value.trim()) items.forEach((o) => o !== d && (o.open = false));
  }));
  // Deep link: faqs.html#financing opens that answer
  const target = location.hash.length > 1 ? faqRoot.querySelector(`.faq[id="${CSS.escape(location.hash.slice(1))}"]`) : null;
  if (target) target.open = true;
}

/* Contact form: three steps with validation */
const form = $("[data-inquiry]");
if (form) {
  const steps = $$("fieldset", form);
  const bars = $$(".progress span", form);
  const back = $("[data-back]", form), next = $("[data-next]", form), submit = $("[data-submit]", form);
  const stepLabel = $(".step-label", form);
  let at = 0;

  const messages = {
    valueMissing: "This field is required.",
    typeMismatch: "Please check the format.",
    patternMismatch: "Please check the format.",
  };
  const validateField = (el) => {
    const wrap = el.closest(".field");
    if (!wrap) return true;
    const ok = el.checkValidity();
    wrap.classList.toggle("invalid", !ok);
    const err = $(".err", wrap);
    if (err && !ok) {
      const key = Object.keys(messages).find((k) => el.validity[k]);
      err.textContent = el.dataset.msg || messages[key] || el.validationMessage;
    }
    return ok;
  };
  const validateStep = () => {
    const fields = $$("input, select, textarea", steps[at]).filter((el) => el.type !== "checkbox" || el.required);
    let firstBad = null;
    for (const el of fields) if (!validateField(el) && !firstBad) firstBad = el;
    // radio groups
    for (const group of $$("[data-required-group]", steps[at])) {
      const ok = $$("input", group).some((r) => r.checked);
      group.closest(".field").classList.toggle("invalid", !ok);
      if (!ok && !firstBad) firstBad = $("input", group);
    }
    firstBad?.focus();
    return !firstBad;
  };
  const show = (n) => {
    steps[at].hidden = true; steps[at].classList.remove("active");
    at = n;
    steps[at].hidden = false; steps[at].classList.add("active");
    bars.forEach((b, i) => b.classList.toggle("done", i <= at));
    stepLabel.textContent = `Step ${at + 1} of ${steps.length}`;
    back.hidden = at === 0;
    next.hidden = at === steps.length - 1;
    submit.hidden = at !== steps.length - 1;
    const top = form.getBoundingClientRect().top + scrollY - 100;
    if (scrollY > top) scrollTo({ top, behavior: reduceMotion ? "auto" : "smooth" });
    $("input, select, textarea", steps[at])?.focus({ preventScroll: true });
  };
  form.addEventListener("input", (e) => e.target.closest(".field.invalid") && validateField(e.target));
  form.addEventListener("change", (e) => {
    const g = e.target.closest("[data-required-group]");
    if (g) g.closest(".field").classList.remove("invalid");
  });
  next.addEventListener("click", () => validateStep() && show(at + 1));
  back.addEventListener("click", () => show(at - 1));
  // Enter on step 1/2 goes forward instead of submitting
  form.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && at < steps.length - 1) { e.preventDefault(); next.click(); }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!validateStep()) return;
    if (form.website.value) return; // honeypot: bots fill hidden fields
    const data = Object.fromEntries(new FormData(form));
    delete data.website;
    submit.disabled = true;
    submit.textContent = "Sending…";
    let sent = false;
    if (FORM_ENDPOINT) {
      try {
        const res = await fetch(FORM_ENDPOINT, {
          method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(data),
        });
        sent = res.ok;
      } catch { sent = false; }
      if (!sent) {
        submit.disabled = false;
        submit.textContent = "Send inquiry";
        alert(`Sorry, that didn't go through. Please try again, or email ${FORM_EMAIL}.`);
        return;
      }
    } else {
      const body = Object.entries(data).map(([k, v]) => `${k}: ${v}`).join("\n");
      location.href = `mailto:${FORM_EMAIL}?subject=${encodeURIComponent(`Franchise inquiry: ${data.firstName} ${data.lastName}`)}&body=${encodeURIComponent(body)}`;
    }
    form.innerHTML = `<div class="form-done" role="status">
      <div class="icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
      <h2>Thank you, ${data.firstName.replace(/[<>&"]/g, "")}!</h2>
      <p class="lead" style="margin-inline:auto">${sent ? "Your inquiry is in." : "Your email app should open with your details filled in. Just press send."}
      If you meet the initial qualifications, our franchise team will reach out to you.</p>
      <a class="btn btn-ghost" href="path-to-own.html">See what happens next</a></div>`;
  });
}
