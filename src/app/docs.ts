import type { SafeStore } from "./storage";
// Several documents in localStorage (through the safe store of storage.ts), and the share-link codec (deflate-raw + base64url in the URL hash).
//
// The first document keeps the old storage key (KEY), so text saved by earlier versions loads unchanged.
// Other documents live under KEY + ":d:" + id. The list (id, name) is under KEY + ":index", the open one under
// KEY + ":active".
// Reads of the index are checked entry by entry (cleanIndex); changes to it are read-modify-write, so tabs merge.

export const KEY = "mathed-web:doc";
export type DocInfo = { id: string; name: string };

const textKey = (id: string) => (id === "0" ? KEY : `${KEY}:d:${id}`);
const ID_OK = /^[A-Za-z0-9_-]{1,40}$/;

/** The document index as stored, checked entry by entry: bad entries are dropped, a missing or odd name is repaired. */
export function cleanIndex(raw: unknown): DocInfo[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>(), out: DocInfo[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object" || typeof (e as any).id !== "string" || !ID_OK.test((e as any).id) || seen.has((e as any).id)) continue;
    const name = typeof (e as any).name === "string" && (e as any).name.trim() ? (e as any).name.slice(0, 200) : "Untitled";
    seen.add((e as any).id);
    out.push({ id: (e as any).id, name });
  }
  return out;
}

export class DocStore {
  list: DocInfo[] = [];
  active = "0";
  /** Called when another tab changed the index (see watch) with no argument, or this document's text with its id. */
  constructor(private ls: SafeStore, private firstText: string, private firstName = "My notes") { this.load(); }

  private readIndex(): DocInfo[] {
    let raw: unknown = null;
    try { raw = JSON.parse(this.ls.get(KEY + ":index") ?? "null"); } catch { /* damaged: treated as empty */ }
    return cleanIndex(raw);
  }
  private load() {
    this.list = this.readIndex();
    if (!this.list.length) {
      // first run, or text saved by the old single-document version: it becomes document "0"
      this.list = [{ id: "0", name: this.firstName }];
      if (this.ls.get(KEY) === null) this.ls.set(KEY, this.firstText);
      this.writeIndex(this.list);
    } else if (JSON.stringify(this.list) !== this.ls.get(KEY + ":index")) this.writeIndex(this.list); // repaired
    const a = this.ls.get(KEY + ":active");
    this.active = a && this.list.some((d) => d.id === a) ? a : this.list[0].id;
  }
  private writeIndex(l: DocInfo[]) { return this.ls.set(KEY + ":index", JSON.stringify(l)); }
  /** Change the index as a read-modify-write on what is stored now, so two tabs adding documents do not lose each other's. */
  private mutate(f: (l: DocInfo[]) => void) {
    const l = this.readIndex();
    if (!l.length) l.push(...this.list);   // the stored index vanished: start from what this tab knows
    f(l);
    this.list = l;
    this.writeIndex(l);
  }
  /** The index changed in another tab: take it (this tab's open document stays, even if the other tab deleted it). */
  refresh(): boolean {
    const l = this.readIndex();
    if (!l.length || JSON.stringify(l) === JSON.stringify(this.list)) return false;
    this.list = l;
    if (!l.some((d) => d.id === this.active)) {
      const mine = this.lastInfo ?? { id: this.active, name: "Untitled" };
      this.mutate((x) => { x.push(mine); });
    }
    return true;
  }
  private lastInfo: DocInfo | null = null;

  info(id = this.active): DocInfo { const d = this.list.find((x) => x.id === id) ?? this.list[0]; if (id === this.active) this.lastInfo = d; return d; }
  read(id = this.active) { return this.ls.get(textKey(id)) ?? ""; }
  /** True when the text is stored for good (false: it only lives in memory, see storage.ts). */
  write(text: string, id = this.active) { return this.ls.set(textKey(id), text); }
  setActive(id: string) { this.active = id; this.lastInfo = null; this.ls.set(KEY + ":active", id); }
  textKeyOf(id = this.active) { return textKey(id); }

  create(name: string, text: string): string {
    let n = Date.now();
    const taken = new Set([...this.list, ...this.readIndex()].map((d) => d.id));
    while (taken.has(String(n))) n++;
    const id = String(n);
    this.write(text, id);
    this.mutate((l) => { l.push({ id, name: name.trim().slice(0, 200) || "Untitled" }); });
    return id;
  }
  rename(id: string, name: string) { const n = name.trim().slice(0, 200) || "Untitled"; this.mutate((l) => { const d = l.find((x) => x.id === id); if (d) d.name = n; }); }
  /** Delete a document; returns the id to open instead. The last document is emptied, not removed. */
  remove(id: string): string {
    if (this.list.length === 1) { this.write("", id); return id; }
    this.mutate((l) => { const k = l.findIndex((x) => x.id === id); if (k >= 0) l.splice(k, 1); });
    if (id !== "0") this.ls.remove(textKey(id));
    else this.ls.remove(KEY); // id 0 may not come back as a stale document: its slot is simply unused
    return this.list[0].id;
  }
}

// ---- share links ----

const b64u = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64u = (s: string) => {
  const t = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(t, (c) => c.charCodeAt(0));
};
async function pipe(data: Uint8Array, ts: { readable: ReadableStream; writable: WritableStream }) {
  const w = ts.writable.getWriter();
  void w.write(data as BufferSource).then(() => w.close()).catch(() => {});
  return new Uint8Array(await new Response(ts.readable).arrayBuffer());
}
export const encodeDoc = async (text: string) => b64u(await pipe(new TextEncoder().encode(text), new CompressionStream("deflate-raw")));
export const MAX_DECODED = 5_000_000;
export class TooLarge extends Error {}
/** Decode a share link's payload. Throws TooLarge when the text would be bigger than MAX_DECODED bytes (a small link can
 * inflate to gigabytes), and another error when the link is damaged. */
export async function decodeDoc(s: string): Promise<string> {
  const ds = new DecompressionStream("deflate-raw");
  const w = ds.writable.getWriter();
  void w.write(unb64u(s.trim().replace(/(%20|\s)+$/g, "")) as BufferSource).then(() => w.close()).catch(() => {});
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > MAX_DECODED) { void reader.cancel().catch(() => {}); throw new TooLarge("the document inside the link is larger than " + MAX_DECODED / 1e6 + " MB"); }
    chunks.push(value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  return new TextDecoder("utf-8", { fatal: true }).decode(all);
}
/** A short fingerprint of a text (FNV-1a, 32 bits, hex), to recognise a share link that was already imported. */
export function fingerprint(t: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0") + "-" + t.length.toString(16);
}
