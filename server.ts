// Dev server on port 8930: builds dist/ at startup, rebuilds when a source file changed, serves it.
import { statSync, readdirSync } from "node:fs";
import { build } from "./build";

const PORT = +(process.env.PORT ?? 8930);
const newest = (dir: string): number =>
  readdirSync(dir, { withFileTypes: true }).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(`${dir}/${e.name}`) : statSync(`${dir}/${e.name}`).mtimeMs), 0);

let builtAt = 0;
async function ensureBuilt() {
  const n = Math.max(newest("src"), newest("public"));
  if (n > builtAt) { builtAt = Date.now(); await build(); console.log("rebuilt dist/"); }
}
await ensureBuilt();

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/" || url.pathname === "/index.html") await ensureBuilt();
    let path = decodeURIComponent(url.pathname);
    if (path === "/") path = "/index.html";
    if (path.includes("..")) return new Response("no", { status: 400 });
    const f = Bun.file("dist" + path);
    if (!(await f.exists())) return new Response("not found", { status: 404 });
    return new Response(f, { headers: { "Cache-Control": "no-cache" } });
  },
});
console.log(`mathed web on http://localhost:${PORT}`);
