// Tiny static server for previewing the site (supports Range requests so iPhone Safari plays the video).
// Run: node preview.mjs   ->  http://127.0.0.1:8090   (PORT=xxxx to change)
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { join, extname, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 8090;
const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".webp": "image/webp",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webm": "video/webm",
};

createServer((req, res) => {
  try { handle(req, res); } catch { if (!res.headersSent) res.writeHead(400); res.end(); }
}).listen(port, "127.0.0.1", () => console.log(`Preview: http://127.0.0.1:${port}`));

function handle(req, res) {
  let path = decodeURIComponent(String(req.url).split(/[?#]/)[0]).replace(/\/{2,}/g, "/");
  if (!path.startsWith("/")) path = "/" + path;
  if (path.endsWith("/")) path += "index.html";
  const file = normalize(join(root, path));
  // Only serve the built site and its assets, never src/, scripts or dotfiles
  const rel = file.slice(root.length);
  if (!file.startsWith(root + "/") || !(/^\/[\w-]+\.html$/.test(rel) || rel.startsWith("/assets/"))) {
    res.writeHead(404).end("Not found"); return;
  }
  let st;
  try { st = statSync(file); if (!st.isFile()) throw 0; } catch { res.writeHead(404).end("Not found"); return; }
  const headers = { "Content-Type": types[extname(file)] || "application/octet-stream", "Accept-Ranges": "bytes",
    "Cache-Control": /^\/assets\/(img|video)\//.test(rel) ? "public, max-age=3600" : "no-cache" };
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
  if (m) {
    const start = m[1] ? +m[1] : Math.max(0, st.size - +m[2]);
    const end = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
    if (start >= st.size || start > end) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }).end(); return; }
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1 });
    if (req.method === "HEAD") return res.end();
    createReadStream(file, { start, end }).on("error", () => res.destroy()).pipe(res);
  } else {
    res.writeHead(200, { ...headers, "Content-Length": st.size });
    if (req.method === "HEAD") return res.end();
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }
}
