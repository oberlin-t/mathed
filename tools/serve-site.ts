// Serves site/ under a subpath, like GitHub Pages does: http://localhost:8932/mathed/
// Env: PORT (8932), MOUNT (/mathed/), SLOW=ms delay per 256 KB chunk of the wasm files (to watch the progress bar),
// GZIP=1 sends the wasm gzipped with no Content-Length, BREAK_WASM=1 answers 404 for the wasm files.
import { gzipSync } from "node:zlib";

const PORT = +(process.env.PORT ?? 8932);
const MOUNT = process.env.MOUNT ?? "/mathed/";
const SLOW = +(process.env.SLOW ?? 0);
const GZIP = !!process.env.GZIP;
const gz = new Map<string, Uint8Array>();

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    let path = decodeURIComponent(url.pathname);
    if (!path.startsWith(MOUNT)) return new Response("outside the mount", { status: 404 });
    path = path.slice(MOUNT.length) || "index.html";
    if (path.endsWith("/")) path += "index.html";
    if (path.includes("..")) return new Response("no", { status: 400 });
    const isWasm = path.endsWith(".wasm");
    if (isWasm && process.env.BREAK_WASM) return new Response("gone", { status: 404 });
    const f = Bun.file("site/" + path);
    if (!(await f.exists())) return new Response("not found", { status: 404 });
    if (!isWasm || (!SLOW && !GZIP)) return new Response(f);
    let body = new Uint8Array(await f.arrayBuffer());
    const headers: Record<string, string> = { "Content-Type": "application/wasm" };
    if (GZIP) {
      if (!gz.has(path)) gz.set(path, gzipSync(body));
      body = gz.get(path)!;
      headers["Content-Encoding"] = "gzip";
    } else headers["Content-Length"] = String(body.length);
    const CH = 262144;
    let i = 0;
    return new Response(new ReadableStream({
      async pull(c) {
        if (i >= body.length) { c.close(); return; }
        if (SLOW) await new Promise((r) => setTimeout(r, SLOW));
        c.enqueue(body.subarray(i, i + CH)); i += CH;
      },
    }), { headers });
  },
});
console.log(`site on http://localhost:${PORT}${MOUNT}`);
