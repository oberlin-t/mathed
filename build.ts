// Bundle the app into dist/: bun build for the TypeScript, plus static files and the wasm.
// `bun run build.ts site` makes the publishable folder site/ instead (minified, no sourcemap, licenses).
import { cp, mkdir, rm, readdir, stat, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";

async function sizes(dir: string, prefix = "", out: Record<string, number> = {}) {
  for (const e of await readdir(`${dir}/${prefix}`, { withFileTypes: true })) {
    const rel = prefix + e.name;
    if (e.isDirectory()) await sizes(dir, rel + "/", out);
    else out[rel] = (await stat(`${dir}/${rel}`)).size;
  }
  return out;
}

// Pyodide 0.29.5 and the sympy and mpmath wheels, downloaded once from https://cdn.jsdelivr.net/pyodide/v0.29.5/full/ into
// public/pyodide/ and served from this site. The runtime loads nothing from a CDN. The build refuses to go on when a file
// differs from the hash recorded here (sympy and mpmath hashes are also the ones in Pyodide's own pyodide-lock.json).
const PYODIDE_SHA256: Record<string, string> = {
  "pyodide.js": "7f832a350240263d9946a9c3c877f7bcdab6c37d6dc65f72cd3be5905dca62dd",
  "pyodide.asm.js": "356c42f69e1695397e9d8670bd3c2e678248cde76e18bdae1731e848537b47d7",
  "pyodide.asm.wasm": "54309a5a2cfd757b1f0fdbc9093c92503f7b341500110329d932487183912718",
  "python_stdlib.zip": "831fd1e535084b972f87c6a35275de3d236efd5166f5e77ce89497710635e73c",
  "pyodide-lock.json": "14d2c2dba101277999e17135e653d8f15389ad1437f53eae213bf0c3cdff723d",
  "sympy-1.13.3-py3-none-any.whl": "87a5b10d3ce6001fe5db3634e73ecfdf1475478bc0dbc114ce5b8c6e7959485f",
  "mpmath-1.3.0-py3-none-any.whl": "a6a52e89fcce4f80c3ef7c55dcca5d8c0a5b51a16e4541086b93892877040af6",
};
async function checkPyodide() {
  for (const [f, want] of Object.entries(PYODIDE_SHA256)) {
    const h = new Bun.CryptoHasher("sha256").update(await Bun.file(`public/pyodide/${f}`).arrayBuffer()).digest("hex");
    if (h !== want) throw new Error(`public/pyodide/${f} has sha256 ${h}, expected ${want}`);
  }
}

export async function build(opts: { out?: string; site?: boolean } = {}) {
  const out = opts.out ?? "dist";
  await checkPyodide();
  await rm(out, { recursive: true, force: true });
  await mkdir(`${out}/wasm`, { recursive: true });
  const r = await Bun.build({
    entrypoints: ["src/app/main.ts"], outdir: out, target: "browser", naming: "main.js",
    sourcemap: opts.site ? "none" : "linked", minify: !!opts.site,
  });
  if (!r.success) { for (const l of r.logs) console.error(l); throw new Error("build failed"); }
  // The typst wasm glue calls `new Function(text)` for a few fixed one-liners. That needs 'unsafe-eval' in the
  // Content-Security-Policy, which would also let any injected string run. Replace those calls by a fixed table instead.
  {
    const f = `${out}/main.js`;
    let js = await readFile(f, "utf8");
    let n = 0;
    js = js.replace(/(?<![\w$.])(?:new\s+)?Function\(([\w$]+)\(([\w$]+),\s*([\w$]+)\),\s*([\w$]+)\(([\w$]+),\s*([\w$]+)\)\)/g, (_m, g, a, b, h, c, d) => { n++; return `__wasmFn(${h}(${c},${d}), ${g}(${a},${b}))`; });
    js = js.replace(/(?<![\w$.])(?:new\s+)?Function\(([\w$]+)\(([\w$]+),\s*([\w$]+)\)\)/g, (_m, g, a, b) => { n++; return `__wasmFn(${g}(${a},${b}))`; });
    // typst.ts's node-only dynamic import helper, built with new Function (never called in a browser)
    js = js.replace(/(?<![\w$.])(?:new\s+)?Function\("m",\s*"return import\(m\)"\)/g, '((m) => { throw new Error("dynamic import is not available here"); })');
    if (n < 2) throw new Error("build: the wasm glue changed, new Function patch did not apply");
    js = `function __wasmFn(body, args) {
  const lit = /^\\s*return\\s+(true|false|null|undefined|-?\\d+(?:\\.\\d+)?)\\s*;?\\s*$/.exec(body);
  if (lit) { const v = JSON.parse(lit[1] === "undefined" ? "null" : lit[1]); return () => (lit[1] === "undefined" ? undefined : v); }
  if (body === "return this" || body === "return globalThis") return () => globalThis;
  const ps = (args === undefined ? "" : String(args)).split(",").map((x) => x.trim()).filter(Boolean);
  const id = /^\\s*return\\s+([A-Za-z_$][\\w$]*)\\s*;?\\s*$/.exec(body);
  if (id && ps.includes(id[1])) { const k = ps.indexOf(id[1]); return (...a) => a[k]; }
  const th = /^\\s*throw\\s+new\\s+Error\\((['"])((?:(?!\\1)[^\\\\])*)\\1\\)\\s*;?\\s*$/.exec(body);
  if (th) return () => { throw new Error(th[2]); };
  throw new Error("blocked by the Content-Security-Policy: " + String(body).slice(0, 40));
}
` + js;
    await writeFile(f, js);
  }
  await cp("src/app/index.html", `${out}/index.html`);
  await cp("src/app/style.css", `${out}/style.css`);
  await cp("src/app/theme-init.js", `${out}/theme-init.js`);
  await cp("src/app/sympy-worker.js", `${out}/sympy-worker.js`);
  await cp("public", out, { recursive: true });
  const w = "node_modules/@myriaddreamin";
  await cp(`${w}/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm`, `${out}/wasm/typst_ts_web_compiler_bg.wasm`);
  await cp(`${w}/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm`, `${out}/wasm/typst_ts_renderer_bg.wasm`);
  // exact file sizes, so the progress bar has a total even when the host gzips without Content-Length
  await writeFile(`${out}/assets.json`, JSON.stringify(await sizes(out)));
  if (opts.site) {
    await mkdir(`${out}/LICENSES`, { recursive: true });
    await cp("licenses", `${out}/LICENSES`, { recursive: true });
    await cp("public/mathed-words-COPYRIGHT.txt", `${out}/LICENSES/SCOWL-COPYRIGHT.txt`);
    for (const [src, name] of [[`${w}/typst.ts/LICENSE`, "typst.ts-LICENSE.txt"], ["node_modules/codemirror/LICENSE", "CodeMirror-LICENSE.txt"]])
      if (existsSync(src)) await cp(src, `${out}/LICENSES/${name}`);
    await cp("licenses/NOTICE.txt", `${out}/NOTICE.txt`);
    await rm(`${out}/LICENSES/NOTICE.txt`);
    await writeFile(`${out}/assets.json`, JSON.stringify(await sizes(out)));
  }
}
if (import.meta.main) {
  const site = process.argv[2] === "site";
  await build(site ? { out: "site", site: true } : {});
  console.log(site ? "built site/" : "built dist/");
}
