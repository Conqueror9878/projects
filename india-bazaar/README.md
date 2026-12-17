# India Bazaar Franchise: website redesign (concept)

A fast, hand-built redesign of the India Bazaar franchise recruitment site (originally WordPress + Elementor).
It has the same seven pages, with rewritten copy, a new design and smoother interactions.

> **Concept build.** India Bazaar has not approved it yet. Pages carry `noindex` until it goes live.
> Brand names, logo and photos belong to India Bazaar LLC.

## What changed vs. the WordPress draft

| | Draft | Redesign |
|---|---|---|
| Homepage download | ~92 MB 4K video + ~10 plugin bundles | ~17 KB code (gzipped) + ~2.6 MB video + lazy-loaded images |
| Dependencies | WordPress, Elementor Pro, 8+ plugins | None (plain HTML/CSS/JS) |
| Copy | Typos, a leftover draft note on the homepage, wording borrowed from a sandwich franchise | Proofread and rewritten |
| Mobile | Slow, cramped | Designed mobile-first; tables turn into cards |
| Contact form | 1 long form, 250-country dropdown | 3-step form with inline validation and a progress bar |
| FAQs | Static list | Category tabs, live search with highlighting, deep links (`faqs.html#financing`) |
| Accessibility | Not checked | Keyboard navigation, focus styles, skip link, reduced-motion support, pausable video |

## Run it

```bash
node build.mjs            # builds src/ into the *.html files here
node build.mjs --watch    # rebuilds on every change
python3 -m http.server 8090   # then open http://localhost:8090
```

The built `*.html` files are committed, so any static host works as-is (Netlify, Cloudflare Pages, GitHub Pages, cPanel).

## Layout

```
src/partials/   head, header (nav), footer, cta: shared by every page
src/pages/      one file per page (front-matter comment sets title/description/nav)
assets/css/     style.css: all styles, brand colours in :root
assets/js/      main.js: menu, scroll reveals, counters, FAQ search, multi-step form
assets/img/     WebP photos + icons;  assets/video/: hero flyover (WebM + MP4)
```

## Before launch

- **Contact form:** set `FORM_ENDPOINT` at the top of `assets/js/main.js` (Formspree, an n8n webhook, etc.).
  Until then it opens the visitor's email app, addressed to support@indiabazaarfranchise.com.
- Remove `<meta name="robots" content="noindex, nofollow">` from `src/partials/head.html`, then rebuild.
- Confirm the open questions in the handoff notes (financial thresholds, Facebook URL, privacy and terms pages).
