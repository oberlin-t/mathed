// Pictures in a document. A picture is one line, #image("img:3f2a9c", width: 60%), and its bytes live in IndexedDB under
// the short content hash. The editor draws the line as an <img> (see editor.ts). Files and share links carry the bytes
// as comment lines at the end:   // img:3f2a9c data:image/webp;base64,....
// Those lines are taken out again when the text is opened (extractImages), so they never show in the editor.

const DB = "mathed-web-images";
const STORE = "img";
export type Stored = { id: string; full: string; type: string; blob: Blob; w: number; h: number };

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((ok, bad) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  }));
}
const tx = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const d = await db();
  return new Promise((ok, bad) => { const r = f(d.transaction(STORE, mode).objectStore(STORE)); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
};

const mem = new Map<string, Stored | null>();       // id -> record (null: known to be missing)
const urls = new Map<string, string>();             // id -> object URL
export const imageListeners: (() => void)[] = [];    // called when a picture arrives (so placeholders redraw)

export async function getImage(id: string): Promise<Stored | null> {
  if (mem.has(id)) return mem.get(id)!;
  let r: Stored | null = null;
  try { r = (await tx<Stored | undefined>("readonly", (s) => s.get(id))) ?? null; } catch { r = null; }
  if (r) {
    // a record from an older version (or tampered with) must pass the same checks as a new one: the bytes decide the type
    const bytes = new Uint8Array(await r.blob.slice(0, 16).arrayBuffer());
    const t = sniff(bytes);
    if (!t) r = null;
    else if (r.blob.type !== t) r = { ...r, type: t, blob: new Blob([r.blob], { type: t }) };
  }
  mem.set(id, r);
  return r;
}
const loading = new Set<string>();
/** The object URL of a stored picture, or undefined while loading or missing. Starts loading on first ask. */
export function imageUrl(id: string): string | undefined {
  const u = urls.get(id);
  if (u) return u;
  const r = mem.get(id);
  if (r) { const nu = URL.createObjectURL(r.blob); urls.set(id, nu); return nu; }
  if (!mem.has(id) && !loading.has(id)) { loading.add(id); void getImage(id).then(() => { loading.delete(id); imageListeners.forEach((f) => f()); }); }
  return undefined;
}
export const imageKnownMissing = (id: string) => mem.has(id) && mem.get(id) === null;

/** The only picture types that are ever stored or shown. The type comes from the bytes (magic numbers), never from a
 * label. SVG is not on the list: it can carry script, so it is rasterized to PNG when it is inserted. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export function sniff(b: Uint8Array): (typeof IMAGE_TYPES)[number] | null {
  const at = (o: number, s: string) => s.split("").every((c, i) => b[o + i] === c.charCodeAt(0));
  if (b.length >= 8 && b[0] === 0x89 && at(1, "PNG") && b[4] === 13 && b[5] === 10 && b[6] === 26 && b[7] === 10) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (b.length >= 6 && (at(0, "GIF87a") || at(0, "GIF89a"))) return "image/gif";
  return null;
}
/** A copy of BLOB typed by its bytes, or null if the bytes are not one of the allowed picture types. */
export async function checkedBlob(blob: Blob): Promise<Blob | null> {
  const t = sniff(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
  return t ? new Blob([blob], { type: t }) : null;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Store a picture under its short hash (6 hex digits; longer if that id already holds different bytes). */
export async function putImage(input: Blob, w: number, h: number): Promise<string> {
  const blob = await checkedBlob(input);
  if (!blob) throw new Error("it is not a PNG, JPEG, WebP or GIF picture");
  const full = hex(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  for (let n = 6; n <= full.length; n += 2) {
    const id = full.slice(0, n);
    const have = await getImage(id);
    if (have && have.full !== full) continue;
    if (!have) {
      const rec: Stored = { id, full, type: blob.type, blob, w, h };
      await tx("readwrite", (s) => s.put(rec));
      mem.set(id, rec);
      imageListeners.forEach((f) => f());
    }
    return id;
  }
  throw new Error("hash collision");
}

// ---- downscaling ----

const MAX_SIDE = 1600;
const decode = async (blob: Blob): Promise<ImageBitmap> => createImageBitmap(blob);
const toBlob = (c: HTMLCanvasElement | OffscreenCanvas, type: string, q?: number): Promise<Blob | null> =>
  c instanceof HTMLCanvasElement ? new Promise((ok) => c.toBlob(ok, type, q)) : (c as OffscreenCanvas).convertToBlob({ type, quality: q }).catch(() => null);

function hasAlpha(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const d = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

/** Draw a picture the browser can decode (SVG, BMP, AVIF ...) into a PNG. The decode happens in an <img>, which never
 * runs script, and the canvas gives back plain pixels: nothing active survives. */
async function rasterize(file: Blob): Promise<{ blob: Blob; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error("the browser could not read it")); img.src = url; });
    let nw = img.naturalWidth || 0, nh = img.naturalHeight || 0;
    if (!nw || !nh) { nw = 800; nh = 600; }
    // vector pictures have no pixel size: draw them large enough to stay sharp, small ones are scaled up to about 1000 px
    const k = Math.min(MAX_SIDE / Math.max(nw, nh), Math.max(1, 1000 / Math.max(nw, nh)));
    const w = Math.max(1, Math.round(nw * k)), h = Math.max(1, Math.round(nh * k));
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d")!.drawImage(img, 0, 0, w, h);
    const png = await toBlob(c, "image/png");
    if (!png) throw new Error("the browser could not re-encode the picture");
    return { blob: png, w, h };
  } finally { URL.revokeObjectURL(url); }
}

/** Shrink a picture file for storing: longest side 1600 px; WebP (JPEG if the browser cannot) at quality 0.85, but PNG
 * stays PNG when it is small or has transparency. GIF is kept as it is (it may be animated). Anything else, SVG
 * included, is drawn into a PNG (see rasterize). What comes out is always PNG, JPEG, WebP or GIF, checked by its bytes. */
export async function prepareImage(file: Blob): Promise<{ blob: Blob; w: number; h: number }> {
  const real = await checkedBlob(file);
  if (!real) {
    if (file.size > 20_000_000) throw new Error("it is too large (the limit is 20 MB)");
    return rasterize(file);
  }
  if (real.type === "image/gif") {
    if (real.size > 1_500_000) throw new Error("the GIF is too large to keep (the limit is 1.5 MB)");
    const bmp = await decode(real).catch(() => null);
    return { blob: real, w: bmp?.width ?? 400, h: bmp?.height ?? 300 };
  }
  file = real;
  const bmp = await decode(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  if (file.type === "image/png" && k === 1 && file.size <= 250_000) return { blob: file, w, h };
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0, w, h);
  if (file.type === "image/png" && hasAlpha(ctx, w, h)) {
    const png = await toBlob(c, "image/png");
    return { blob: png && (k < 1 || png.size < file.size) ? png : file, w, h };
  }
  // a flat background under JPEG/WebP: nothing is transparent here (PNG without alpha, or a JPEG)
  let out = await toBlob(c, "image/webp", 0.85);
  if (!out || out.type !== "image/webp") out = await toBlob(c, "image/jpeg", 0.85);
  if (!out) throw new Error("the browser could not re-encode the picture");
  if (k === 1 && out.size >= file.size) return { blob: file, w, h };
  return { blob: out, w, h };
}

/** The line for a stored picture. Width is a percentage of the text column. */
export function imageLine(id: string, w: number): string {
  const pct = Math.min(60, Math.max(10, Math.round(w / 10)));
  return `#image("img:${id}", width: ${pct}%)`;
}
export const IMAGE_LINE = /^#image\(\s*"img:([0-9a-f]{4,64})"\s*(?:,\s*width:\s*(\d+(?:\.\d+)?)%\s*)?\)\s*$/;
export function parseImageLine(line: string): { id: string; pct: number | null } | null {
  const m = IMAGE_LINE.exec(line);
  return m ? { id: m[1], pct: m[2] ? +m[2] : null } : null;
}

// ---- carrying pictures in text ----

const DATA_LINE = /^\/\/ img:([0-9a-f]{4,64}) data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)\s*$/;
const MAX_DATA_BYTES = 12_000_000;

const toDataUrl = (blob: Blob) => new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => bad(r.error); r.readAsDataURL(blob); });
/** Decode base64 by hand (fetch of a data: URL would need connect-src data: in the CSP). */
const fromBase64 = (b64: string): Uint8Array => {
  if (b64.length > MAX_DATA_BYTES * 1.4) throw new Error("the picture is too large");
  const t = atob(b64);
  return Uint8Array.from(t, (c) => c.charCodeAt(0));
};

export const referencedIds = (text: string): string[] => {
  const ids = new Set<string>();
  for (const l of text.split("\n")) { const p = parseImageLine(l); if (p) ids.add(p.id); }
  return [...ids];
};

/** The text plus one `// img:ID data:...` line for each picture it uses (those that are stored here). Returns the byte size too.
 * The lines follow the text after exactly one line break, which extractImages takes away again. */
export async function withImages(text: string): Promise<{ text: string; count: number; bytes: number }> {
  const lines: string[] = [];
  for (const id of referencedIds(text)) {
    const r = await getImage(id);
    if (r) lines.push(`// img:${id} ${await toDataUrl(r.blob)}`);
  }
  if (!lines.length) return { text, count: 0, bytes: 0 };
  const extra = lines.join("\n");
  return { text: text + "\n" + extra + "\n", count: lines.length, bytes: extra.length };
}

const ANY_DATA_LINE = /^\/\/ img:[0-9a-f]{4,64} data:/;

/** Take the `// img:` lines out of TEXT, store the pictures, and return the clean text. A picture line that is not a
 * PNG, JPEG, WebP or GIF (SVG, a wrong label, damaged bytes) is dropped and counted in `rejected`; the line that used it
 * then shows the placeholder. */
export async function extractImages(text: string): Promise<{ text: string; count: number; rejected: number }> {
  if (!text.includes("// img:")) return { text, count: 0, rejected: 0 };
  const keep: string[] = [];
  const rename = new Map<string, string>();
  let count = 0, rejected = 0, found = false;
  for (const l of text.split("\n")) {
    const m = DATA_LINE.exec(l);
    if (!m) { if (ANY_DATA_LINE.test(l)) { found = true; rejected++; } else keep.push(l); continue; }
    found = true;
    try {
      // putImage checks the magic bytes: a line that says png but holds an SVG (or anything else) is dropped
      const id = await putImage(new Blob([fromBase64(m[2]) as BlobPart]), 0, 0);
      count++;
      if (id !== m[1]) rename.set(m[1], id);  // the id was taken here by other bytes: longer id, references renamed
    } catch { rejected++; }
  }
  if (!found) return { text, count: 0, rejected: 0 };
  if (keep.length && keep[keep.length - 1] === "") keep.pop();   // the line break withImages put before the picture lines
  let out = keep.join("\n");
  for (const [a, b] of rename) out = out.split(`"img:${a}"`).join(`"img:${b}"`);
  return { text: out, count, rejected };
}
