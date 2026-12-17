// Assembles the site: src/pages/*.html + shared partials -> *.html in this folder.
// No dependencies. Run: node build.mjs   (or: node build.mjs --watch)
//
// Each page starts with a front-matter comment:
//   <!--
//   title: Page title
//   description: One sentence for search engines
//   nav: why            (which nav link is highlighted)
//   bodyClass: home     (optional)
//   -->
import { readFileSync, writeFileSync, readdirSync, watch } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const partial = (name) => readFileSync(join(src, "partials", `${name}.html`), "utf8");

function build() {
  // Cache-busting: link CSS/JS with a hash of their contents, so browsers fetch new versions immediately
  const ver = (f) => createHash("sha1").update(readFileSync(join(root, f))).digest("hex").slice(0, 8);
  const cssV = ver("assets/css/style.css"), jsV = ver("assets/js/main.js");
  const head = partial("head"), header = partial("header"), footer = partial("footer"), cta = partial("cta");
  for (const file of readdirSync(join(src, "pages")).filter((f) => f.endsWith(".html"))) {
    const raw = readFileSync(join(src, "pages", file), "utf8");
    const m = raw.match(/^<!--([\s\S]*?)-->\s*/);
    const meta = {};
    if (m) for (const line of m[1].split("\n")) {
      const i = line.indexOf(":");
      if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    const body = m ? raw.slice(m[0].length) : raw;
    const fill = (s) => s
      .replaceAll("{{title}}", meta.title ?? "India Bazaar Franchise")
      .replaceAll("{{description}}", meta.description ?? "")
      .replaceAll("{{page}}", file)
      .replaceAll("{{bodyClass}}", meta.bodyClass ?? "inner");
    const nav = header.replace(new RegExp(`(data-nav="${meta.nav}")`, "g"), '$1 aria-current="page"');
    const html = `<!doctype html>
<html lang="en">
${fill(head).replace("assets/css/style.css", `assets/css/style.css?v=${cssV}`)}
<body class="${fill("{{bodyClass}}")}">
${nav}
<main id="main">
${body.replaceAll("{{cta}}", cta).trim()}
</main>
${footer}
<script src="assets/js/main.js?v=${jsV}" defer></script>
</body>
</html>
`;
    writeFileSync(join(root, file), html);
  }
  console.log(`[build] ${new Date().toLocaleTimeString()} done`);
}

build();
if (process.argv.includes("--watch")) {
  let t;
  watch(src, { recursive: true }, () => { clearTimeout(t); t = setTimeout(build, 80); });
  console.log("[build] watching src/ for changes…");
}
