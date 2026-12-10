// Typst in the browser: compile one small document per line with typst.ts (WebAssembly),
// read the `<mk>` markers back with the compiler's query, render the vector output to SVG.
// This plays the role of mathed--compile (two typst CLI runs) in the Emacs original.
import { createTypstCompiler, createTypstRenderer, loadFonts } from "@myriaddreamin/typst.ts";
import { Meta, marksFromQuery } from "../core";

export type Render = {
  id: number;      // short handle for the DOM
  svg: string;     // typst.ts SVG (defs + body, no css/js)
  meta: Meta;      // size in pt and the markers
  compileMs: number;
  svgMs: number;
};
/** Download state of the wasm files and fonts, for the progress bar. `total` is 0 when the size is not known. */
export const loadState = {
  received: 0, total: 0, known: false, done: false, error: "" as string,
  listeners: [] as (() => void)[],
  emit() { for (const l of this.listeners) l(); },
};

/** Fetch one file and count the bytes as they arrive (decoded bytes: gzip is already undone by the browser). */
async function fetchCounted(url: string): Promise<Uint8Array> {
  // A dropped connection on a big file retries twice; the progress count is rolled back for the lost part.
  for (let attempt = 0; ; attempt++) {
    const got = { n: 0 };
    try { return await fetchOnce(url, got); } catch (e) {
      loadState.received -= got.n; loadState.emit();
      if (attempt >= 2 || /HTTP \d/.test(String(e))) throw e;
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
}

async function fetchOnce(url: string, got: { n: number }): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.split("/").slice(-2).join("/")}: HTTP ${r.status}`);
  if (!r.body) { const b = new Uint8Array(await r.arrayBuffer()); loadState.received += b.length; got.n += b.length; loadState.emit(); return b; }
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); n += value.length;
    loadState.received += value.length; got.n += value.length; loadState.emit();
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** Asset URL next to main.js, so the site works under any subpath and without a trailing slash. */
const asset = (p: string) => new URL(p, import.meta.url).href;

/** Make a typst SVG safe to put in the page: links are unwrapped (their children stay), script, style, foreignObject,
 * animation and embedding elements go, every on* attribute goes, and so does every href that is not a #fragment
 * (glyph `<use>` elements need those). The typst output has none of these for ordinary math; this is defence in depth. */
export function sanitizeSvg(svg: string): string {
  const t = document.createElement("template");   // inert: nothing in it runs or loads
  t.innerHTML = svg;
  const BAD = new Set(["script", "style", "foreignobject", "iframe", "object", "embed", "link", "meta", "animate", "set", "animatetransform", "animatemotion", "handler", "listener"]);
  const walk = (parent: ParentNode) => {
    for (const el of [...parent.children]) {
      const name = el.localName.toLowerCase();
      if (BAD.has(name)) { el.remove(); continue; }
      walk(el);
      if (name === "a") { el.replaceWith(...el.childNodes); continue; }
      for (const a of [...el.attributes]) {
        const n = a.name.toLowerCase(), v = a.value.trim();
        if (n.startsWith("on")) el.removeAttribute(a.name);
        else if ((n === "href" || n.endsWith(":href")) && !v.startsWith("#")) el.removeAttribute(a.name);
        else if (n === "style" && /url\(|expression|javascript:/i.test(v)) el.removeAttribute(a.name);
        else if (/^\s*javascript:/i.test(v)) el.removeAttribute(a.name);
      }
    }
  };
  walk(t.content);
  return t.innerHTML;
}

/** errLine: the line (1-based, in the typst source; typst.ts counts from 0) of the first error, when the compiler says where it is. */
export type RenderResult = { ok: true; render: Render } | { ok: false; error: string; errLine?: number };

type Job = { src: string; prio: number; t0?: number; resolve: (r: RenderResult) => void };

const FONT_FILES = ["MathedSans-Regular.ttf", "MathedSans-Bold.ttf", "MathedSans-Italic.ttf", "MathedSansMath-Regular.otf"];

export class RenderService {
  private compiler = createTypstCompiler();
  private renderer = createTypstRenderer();
  ready: Promise<void>;
  /** Source text -> result. The source (preamble + body) is the whole cache key. */
  cache = new Map<string, RenderResult>();
  private queue: Job[] = [];
  private waiting = new Map<string, Job>();
  private running = false;
  private nextId = 0;
  /** Called after each finished compile, with the source and the keypress time (if any). */
  onDone: (src: string, t0?: number) => void = () => {};
  /** Every compile time, for the console log and README numbers. */
  log: { src: string; compileMs: number; svgMs: number }[] = [];

  constructor() {
    this.ready = this.init();
    this.ready.catch(() => {}); // the failure is shown by the progress bar; pump() sees it again
  }

  private async init() {
    try {
      // build.ts writes assets.json with the real (uncompressed) sizes: that gives an exact total even when the
      // server gzips and sends no Content-Length. Without it the bar is indeterminate.
      try {
        const sizes: Record<string, number> = await fetch(asset("assets.json")).then((r) => r.json());
        const t = [...FONT_FILES.map((f) => `fonts/${f}`), "wasm/typst_ts_web_compiler_bg.wasm", "wasm/typst_ts_renderer_bg.wasm"]
          .reduce((m, f) => m + (sizes[f] ?? NaN), 0);
        if (Number.isFinite(t) && t > 0) { loadState.total = t; loadState.known = true; }
      } catch { /* indeterminate */ }
      loadState.emit();
      const [fonts, cwasm, rwasm] = await Promise.all([
        Promise.all(FONT_FILES.map((f) => fetchCounted(asset(`fonts/${f}`)))),
        fetchCounted(asset("wasm/typst_ts_web_compiler_bg.wasm")),
        fetchCounted(asset("wasm/typst_ts_renderer_bg.wasm")),
      ]);
      await Promise.all([
        this.compiler.init({
          // Only the bundled fonts: nothing from system fonts or a CDN.
          // `loadFonts([], {assets: false})` switches typst.ts's default font download (cdn.jsdelivr.net) off.
          beforeBuild: [loadFonts([], { assets: false }), async (_: unknown, ctx: any) => { for (const f of fonts) await ctx.builder.add_raw_font(f); }],
          getModule: () => cwasm,
        } as any),
        this.renderer.init({ getModule: () => rwasm } as any),
      ]);
      loadState.done = true; loadState.emit();
    } catch (e) {
      loadState.error = String((e as Error)?.message ?? e); loadState.emit();
      throw e;
    }
  }

  /** True while a compile is running or queued. */
  get busy() { return this.running || this.queue.length > 0; }

  /** The cached result, if the line has been compiled. */
  get(src: string) { return this.cache.get(src); }

  /** Ask for a render. prio > 0 jumps the queue (the line being edited). */
  request(src: string, prio = 0, t0?: number): Promise<RenderResult> {
    const hit = this.cache.get(src);
    if (hit) return Promise.resolve(hit);
    const pending = this.waiting.get(src);
    if (pending) {
      if (prio > pending.prio) pending.prio = prio;
      if (t0 !== undefined) pending.t0 = t0;
      return new Promise((res) => { const old = pending.resolve; pending.resolve = (r) => { old(r); res(r); }; });
    }
    // a newer state of the line being edited makes older queued ones pointless
    if (prio > 0) for (const j of this.queue.filter((x) => x.prio > 0)) { this.waiting.delete(j.src); }
    if (prio > 0) this.queue = this.queue.filter((x) => x.prio <= 0);
    return new Promise((resolve) => {
      const job: Job = { src, prio, t0, resolve };
      this.waiting.set(src, job);
      this.queue.push(job);
      void this.pump().catch(() => {}); // a failed wasm load is reported by loadState
    });
  }

  /** Drop queued jobs that nobody wants any more (stale keystroke states of the live line). */
  cancel(src: string) {
    const j = this.waiting.get(src);
    if (!j || this.running && this.queue.indexOf(j) < 0) return;
    this.queue = this.queue.filter((x) => x !== j);
    this.waiting.delete(src);
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      await this.ready;
      while (this.queue.length) {
        // highest priority first, then oldest
        let bi = 0;
        for (let i = 1; i < this.queue.length; i++) if (this.queue[i].prio > this.queue[bi].prio) bi = i;
        const job = this.queue.splice(bi, 1)[0];
        this.waiting.delete(job.src);
        const res = await this.compile(job.src);
        this.cache.set(job.src, res);
        if (this.cache.size > 4000) this.cache.delete(this.cache.keys().next().value!);
        job.resolve(res);
        this.onDone(job.src, job.t0);
        // let keystrokes in between background compiles
        if (this.queue.length && this.queue[0].prio <= 0) await new Promise((r) => setTimeout(r, 0));
      }
    } finally { this.running = false; }
  }

  private async compile(src: string): Promise<RenderResult> {
    const t0 = performance.now();
    this.compiler.addSource("/main.typ", src);
    try {
      const got = await this.compiler.runWithWorld({ mainFilePath: "/main.typ" } as any, async (w: any) => {
        const cr = await w.compile({ diagnostics: "full" });
        if (cr.hasError || (cr.diagnostics ?? []).some((d: any) => d.severity === "error")) {
          const ds: any[] = (cr.diagnostics ?? []).filter((d: any) => d.severity === "error");
          const m = /^(\d+):/.exec(String(ds[0]?.range ?? ""));
          return { error: (cr.diagnostics ?? []).map((d: any) => d.message).join("; ") || "compile error", errLine: m ? +m[1] + 1 : undefined };
        }
        const q = await w.query({ selector: "<mk>", field: "value" });
        const v = await w.vector();
        return { q, vec: v.result as Uint8Array | undefined };
      });
      if ("error" in got) return { ok: false, error: got.error as string, errLine: (got as any).errLine };
      const t1 = performance.now();
      const raw: string = await this.renderer.runWithSession(async (s: any) => {
        this.renderer.manipulateData({ renderSession: s, action: "reset", data: got.vec! });
        return this.renderer.renderSvg({ renderSession: s, data_selection: { body: true, defs: true, css: false, js: false } } as any);
      });
      const svg = sanitizeSvg(raw);
      const t2 = performance.now();
      const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
      const meta: Meta = { w: m ? +m[1] : 0, h: m ? +m[2] : 0, marks: marksFromQuery(got.q as any[]) };
      this.log.push({ src, compileMs: t1 - t0, svgMs: t2 - t1 });
      return { ok: true, render: { id: ++this.nextId, svg, meta, compileMs: t1 - t0, svgMs: t2 - t1 } };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }
}
