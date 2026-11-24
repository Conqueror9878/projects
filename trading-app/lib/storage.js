// Tiny JSON-file database for synced settings, drawings, alerts and push subscriptions.
// Writes are debounced and atomic (write a temp file, then rename).
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export function openStore(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "state.json");
  const data = { kv: {}, alerts: [], subscriptions: [] };
  try {
    Object.assign(data, JSON.parse(readFileSync(file, "utf8")));
  } catch (e) {
    if (e.code !== "ENOENT") console.error("Could not read", file, e.message);
  }
  let timer = null;
  function flush() {
    clearTimeout(timer);
    timer = null;
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, file);
  }
  return {
    data,
    save() { if (!timer) timer = setTimeout(flush, 300); },
    flush,
  };
}
