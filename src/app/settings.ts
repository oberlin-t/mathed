// Settings: the OpenRouter key, the model, reasoning effort, provider sort, and the theme. Also the model list.
import { KEY } from "./docs";
import { ls, ss, SafeStore } from "./storage";
import { DEFAULT_MODEL } from "./ai";
import { ThemePref, applyTheme, themePref, ACCENTS, Accent, accentPref, applyAccent } from "./theme";
import { BROWSER_NOTE, LayoutPref, detectedLayout, layoutPref, setLayoutPref } from "./kblayout";
import type { KeymapName } from "./keymaps";
import { SMOOTHINGS, Smoothing, smoothingPref, setSmoothingPref } from "./ink";

const K_KEY = KEY + ":openrouter-key";
const K_MODEL = KEY + ":ai-model";
const K_EFFORT = KEY + ":ai-effort";
const K_SORT = KEY + ":ai-sort";
const K_MARKERS = KEY + ":show-markers";
const K_GHOSTS = KEY + ":ghost-brackets";
const K_MODELS = KEY + ":ai-models";
export const MODELS_URL = "https://openrouter.ai/api/v1/models";

const get = (s: SafeStore, k: string) => s.get(k);

export const settings = {
  get key(): string { return get(ss, K_KEY) ?? get(ls, K_KEY) ?? ""; },
  get remembered(): boolean { return get(ls, K_KEY) !== null; },
  setKey(k: string, remember: boolean) {
    ss.remove(K_KEY); ls.remove(K_KEY);
    k = k.trim();
    if (k) (remember ? ls : ss).set(K_KEY, k);
  },
  forgetKey() { ss.remove(K_KEY); ls.remove(K_KEY); },
  get model(): string { return get(ls, K_MODEL) || DEFAULT_MODEL; },
  set model(m: string) { ls.set(K_MODEL, m); },
  get effort(): string { return get(ls, K_EFFORT) || "low"; },
  set effort(v: string) { ls.set(K_EFFORT, v); },
  /** Show the dimmed `>` prefixes and string quotes (a core option, wired by the caller through onShowMarkers). */
  get showMarkers(): boolean { return get(ls, K_MARKERS) !== "0"; },
  set showMarkers(v: boolean) { ls.set(K_MARKERS, v ? "1" : "0"); for (const f of settings.onShowMarkers) f(v); },
  onShowMarkers: [] as ((on: boolean) => void)[],
  /** Dim ghost closers for unclosed brackets (core option opts.ghosts, default on). */
  get ghosts(): boolean { return get(ls, K_GHOSTS) !== "0"; },
  set ghosts(v: boolean) { ls.set(K_GHOSTS, v ? "1" : "0"); for (const f of settings.onGhosts) f(v); },
  onGhosts: [] as ((on: boolean) => void)[],
  get sort(): string { return get(ls, K_SORT) || "latency"; },
  set sort(v: string) { ls.set(K_SORT, v); },
};

// ---- the model list ----

export type ModelInfo = { id: string; name: string; ctx: number; pIn: number; pOut: number; tools: boolean | null };

const DAY = 24 * 3600 * 1000;
let memo: ModelInfo[] | null = null;

function parse(data: any[]): ModelInfo[] {
  const num = (x: any) => { const n = Number(x); return Number.isFinite(n) ? n * 1e6 : NaN; };
  return data.filter((m) => m && typeof m.id === "string").map((m) => ({
    id: m.id, name: String(m.name ?? m.id), ctx: Number(m.context_length) || 0,
    pIn: num(m.pricing?.prompt), pOut: num(m.pricing?.completion),
    tools: Array.isArray(m.supported_parameters) ? m.supported_parameters.includes("tools") : null,
  }));
}

const validModel = (m: any): m is ModelInfo =>
  !!m && typeof m.id === "string" && typeof m.name === "string" && m.id.length < 200 && m.name.length < 300 &&
  typeof m.ctx === "number" && (m.pIn === null || typeof m.pIn === "number") && (m.pOut === null || typeof m.pOut === "number") && (m.tools === null || typeof m.tools === "boolean");

/** The public model list, from localStorage when it is less than a day old. Throws when it cannot be had. */
export async function loadModels(force = false): Promise<ModelInfo[]> {
  if (memo && !force) return memo;
  if (!force) {
    try {
      const c = JSON.parse(get(ls, K_MODELS) ?? "null");
      // the cache is only trusted after a check of every entry (it is plain text any script on this origin could have written)
      const good = c && Array.isArray(c.list) ? c.list.filter(validModel).map((m: any) => ({ ...m, pIn: m.pIn ?? NaN, pOut: m.pOut ?? NaN })) : [];
      if (c && good.length && Number.isFinite(c.t) && Date.now() - c.t < DAY) return (memo = good);
    } catch { /* refetch */ }
  }
  const r = await fetch(MODELS_URL);
  if (!r.ok) throw new Error("HTTP " + r.status);
  const list = parse((await r.json()).data ?? []);
  if (!list.length) throw new Error("the list is empty");
  memo = list;
  ls.set(K_MODELS, JSON.stringify({ t: Date.now(), list }));
  return list;
}

/** Keep only models that can call tools, when the API says which ones can. */
export const usable = (list: ModelInfo[]) => list.filter((m) => m.tools !== false);

const ver = (s: string) => s.split(".").map(Number);
const newer = (a: string, b: string) => { const x = ver(a), y = ver(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); return false; };

/** Families whose newest member (by version number in the id) is offered at the top. Matched against the live list. */
const FAMILIES: RegExp[] = [
  /^anthropic\/claude-sonnet-([\d.]+)$/, /^anthropic\/claude-opus-([\d.]+)$/, /^anthropic\/claude-haiku-([\d.]+)$/,
  /^google\/gemini-([\d.]+)-flash$/, /^deepseek\/deepseek-v([\d.]+)-flash$/, /^x-ai\/grok-([\d.]+)$/,
  /^openai\/gpt-([\d.]+)-sol$/, /^moonshotai\/kimi-k([\d.]+)-pro$/,
];

/** The short list: the default model first, then the newest model of each family that exists right now. */
export function curated(list: ModelInfo[]): ModelInfo[] {
  const ok = usable(list);
  const out: ModelInfo[] = [];
  const def = ok.find((m) => m.id === DEFAULT_MODEL);
  if (def) out.push(def);
  for (const re of FAMILIES) {
    let best: ModelInfo | null = null, bv = "";
    for (const m of ok) { const x = re.exec(m.id); if (x && (!best || newer(x[1], bv))) { best = m; bv = x[1]; } }
    if (best && !out.includes(best)) out.push(best);
  }
  return out;
}

const fmtCtx = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + "M" : n >= 1000 ? Math.round(n / 1000) + "k" : String(n)) + " ctx";
const fmtPrice = (p: number) => (Number.isNaN(p) ? "?" : p === 0 ? "free" : "$" + (p >= 10 ? p.toFixed(0) : p.toFixed(2).replace(/\.?0+$/, "")));
export const modelLine = (m: ModelInfo) => `${m.ctx ? fmtCtx(m.ctx) + ", " : ""}${fmtPrice(m.pIn)} in / ${fmtPrice(m.pOut)} out per M tokens`;

// ---- the panel ----

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

export function createSettingsPanel(root: HTMLElement, onClose: () => void, keys: { keys(): KeymapName; setKeys(n: KeymapName): void }) {
  let modelsOpen = false;
  let query = "";
  let models: ModelInfo[] | null = null;
  let modelsErr = "";
  let loading = false;

  const draw = (focus?: "key", note = "") => {
    const t = themePref();
    root.innerHTML = `<h2>Settings</h2>${note ? `<p class="warn">${esc(note)}</p>` : ""}
<h3>AI key</h3>
<p>The AI commands (simplify, and the others after C-e) call OpenRouter with your own key. Use a key that has a credit limit, so a mistake cannot cost much. mathed sends the key only to openrouter.ai. The key is never part of a share link or a download. You can get a key at <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>.</p>
<div class="srow"><input id="set-key" type="password" autocomplete="off" spellcheck="false" placeholder="sk-or-..." value="${esc(settings.key)}"><button id="set-forget">Forget key</button></div>
<label class="chk"><input type="checkbox" id="set-remember" ${settings.remembered ? "checked" : ""}> Remember on this device (if you leave this off, mathed forgets the key when you close the tab)</label>
<p id="set-keystate" class="note">${settings.key ? (settings.remembered ? "A key is saved on this device." : "A key is kept for this tab only.") : "No key yet. Without a key, only plain arithmetic works."}</p>
<h3>Model</h3>
<div class="srow"><button id="set-model" class="wide" title="Choose the model">${esc(settings.model)} &#x25BE;</button></div>
<div id="set-models" ${modelsOpen ? "" : "hidden"}></div>
<div class="srow"><label>Reasoning effort <select id="set-effort">${["minimal", "low", "medium", "high"].map((v) => `<option${settings.effort === v ? " selected" : ""}>${v}</option>`).join("")}</select></label>
<label>Provider sort <select id="set-sort">${[["latency", "fastest (latency)"], ["price", "cheapest (price)"], ["throughput", "throughput"]].map(([v, l]) => `<option value="${v}"${settings.sort === v ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
<h3>Keys</h3>
<div class="srow"><label>Keys <select id="s-keys">${(["plain", "home", "vim"] as KeymapName[]).map((v) => `<option value="${v}"${keys.keys() === v ? " selected" : ""}>${v === "home" ? "home row" : v}${v === "plain" ? " (ordinary arrows and Ctrl+Z)" : v === "home" ? " (Emacs style, on the home row)" : ""}</option>`).join("")}</select></label></div>
<div class="srow" id="set-layout">Keyboard layout ${(["auto", "qwerty", "dvorak"] as LayoutPref[]).map((v) => `<label class="chk"><input type="radio" name="layout" value="${v}"${layoutPref() === v ? " checked" : ""}> ${v === "auto" ? "Auto" : v === "qwerty" ? "QWERTY" : "Dvorak"}</label>`).join("")}</div>
<p class="note">The home-row keys are the same physical keys on both layouts. The layout only changes how help and hints name them. Auto asks the browser${layoutPref() === "auto" ? " (it says " + (detectedLayout() === "dvorak" ? "Dvorak" : "QWERTY") + ")" : ""}. A browser that cannot answer counts as QWERTY.</p>
<p class="note" id="set-browser-note">${BROWSER_NOTE}</p>
<h3>Appearance</h3>
<div class="srow" id="set-theme">${(["dark", "light", "system"] as ThemePref[]).map((v) => `<label class="chk"><input type="radio" name="theme" value="${v}"${t === v ? " checked" : ""}> ${v === "system" ? "Follow system" : v[0].toUpperCase() + v.slice(1)}</label>`).join("")}</div>
<div class="srow"><label>Accent colour <select id="set-accent">${ACCENTS.map((v) => `<option value="${v}"${accentPref() === v ? " selected" : ""}>${v}</option>`).join("")}</select></label></div>
<div class="srow" id="set-smoothing">Drawing smoothness ${SMOOTHINGS.map((v) => `<label class="chk"><input type="radio" name="smoothing" value="${v}"${smoothingPref() === v ? " checked" : ""}> ${v[0].toUpperCase() + v.slice(1)}</label>`).join("")}</div>
<p class="note">This setting smooths freehand strokes. Off keeps your points. Light averages neighbouring points. Smooth and Strong let the pen trail the pointer on a short string while you draw. When you lift the pen, they fit curves and keep sharp corners. The setting applies to new strokes.</p>
<label class="chk"><input type="checkbox" id="set-markers" ${settings.showMarkers ? "checked" : ""}> Show markers (dim &gt; prefixes and string quotes)</label>
<label class="chk"><input type="checkbox" id="set-ghosts" ${settings.ghosts ? "checked" : ""}> Ghost brackets (an unclosed bracket shows a dim closing bracket. Press Right or Tab to make it real.)</label>
<button class="close" id="set-close">Close</button>`;
    const q = <T extends HTMLElement>(id: string) => root.querySelector("#" + id) as T;
    const keyIn = q<HTMLInputElement>("set-key"), rem = q<HTMLInputElement>("set-remember");
    const saveKey = () => {
      settings.setKey(keyIn.value, rem.checked);
      q("set-keystate").textContent = settings.key ? (settings.remembered ? "A key is saved on this device." : "A key is kept for this tab only.") : "No key yet. Without a key, only plain arithmetic works.";
    };
    keyIn.oninput = saveKey;
    rem.onchange = saveKey;
    q("set-forget").onclick = () => { settings.forgetKey(); keyIn.value = ""; rem.checked = false; saveKey(); };
    q<HTMLSelectElement>("s-keys").onchange = (e) => { keys.setKeys((e.target as HTMLSelectElement).value as KeymapName); };
    root.querySelectorAll<HTMLInputElement>('input[name="layout"]').forEach((r) => r.onchange = () => setLayoutPref(r.value as LayoutPref));
    q<HTMLSelectElement>("set-effort").onchange = (e) => { settings.effort = (e.target as HTMLSelectElement).value; };
    q<HTMLSelectElement>("set-sort").onchange = (e) => { settings.sort = (e.target as HTMLSelectElement).value; };
    root.querySelectorAll<HTMLInputElement>('input[name="theme"]').forEach((r) => r.onchange = () => { applyTheme(r.value as ThemePref, true); });
    q<HTMLSelectElement>("set-accent").onchange = (e) => { applyAccent((e.target as HTMLSelectElement).value as Accent, true); };
    root.querySelectorAll<HTMLInputElement>('input[name="smoothing"]').forEach((r) => r.onchange = () => setSmoothingPref(r.value as Smoothing));
    q<HTMLInputElement>("set-markers").onchange = (e) => { settings.showMarkers = (e.target as HTMLInputElement).checked; };
    q<HTMLInputElement>("set-ghosts").onchange = (e) => { settings.ghosts = (e.target as HTMLInputElement).checked; };
    q("set-close").onclick = onClose;
    q("set-model").onclick = () => { modelsOpen = !modelsOpen; q("set-models").hidden = !modelsOpen; if (modelsOpen) { drawModels(); void fetchList(); } };
    if (modelsOpen) { drawModels(); if (!models) void fetchList(); }
    if (focus === "key") keyIn.focus();
    root.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Escape") onClose(); };
  };

  const fetchList = async (force = false) => {
    if (loading) return;
    loading = true; modelsErr = "";
    try { models = await loadModels(force); } catch (e) { modelsErr = "mathed could not load the model list (" + (e as Error).message + "). You can still type a model id below."; }
    loading = false;
    if (modelsOpen) drawModels();
  };

  const drawModels = () => {
    const box = root.querySelector("#set-models") as HTMLElement | null;
    if (!box) return;
    const keep = box.querySelector("input") as HTMLInputElement | null;
    const had = keep && document.activeElement === keep;
    const row = (m: ModelInfo) => `<div class="mrow${m.id === settings.model ? " cur" : ""}" data-id="${esc(m.id)}"><b>${esc(m.name)}</b> <span class="mid">${esc(m.id)}</span><span class="mmeta">${esc(modelLine(m))}</span></div>`;
    let h = `<input id="set-search" placeholder="Search by name or id" value="${esc(query)}" autocomplete="off" spellcheck="false">`;
    if (!models) h += `<p class="note">${modelsErr ? esc(modelsErr) : "Loading the model list from openrouter.ai..."}</p>`;
    else {
      const ok = usable(models);
      const qs = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const hit = (m: ModelInfo) => qs.every((w) => m.id.toLowerCase().includes(w) || m.name.toLowerCase().includes(w));
      const cur = curated(models).filter(hit);
      const all = ok.filter(hit);
      if (cur.length) h += `<div class="mhead">Suggested</div>` + cur.map(row).join("");
      h += `<div class="mhead">All models that can call tools (${all.length} of ${models.length})</div>` + all.slice(0, 300).map(row).join("") +
        (all.length > 300 ? `<p class="note">${all.length - 300} more. Type in the search box to find them.</p>` : "");
    }
    h += `<div class="srow"><input id="set-custom" placeholder="Or type a model id, then press Enter" autocomplete="off" spellcheck="false"><button id="set-refresh">Refresh list</button></div>`;
    box.innerHTML = h;
    box.querySelectorAll<HTMLElement>(".mrow").forEach((r) => r.onclick = () => { settings.model = r.dataset.id!; (root.querySelector("#set-model") as HTMLElement).innerHTML = esc(settings.model) + " &#x25BE;"; modelsOpen = false; box.hidden = true; });
    const s = box.querySelector("#set-search") as HTMLInputElement;
    s.oninput = () => { query = s.value; drawModels(); };
    if (had) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
    const c = box.querySelector("#set-custom") as HTMLInputElement;
    c.onkeydown = (e) => { if (e.key === "Enter" && c.value.trim()) { settings.model = c.value.trim(); draw(); } };
    (box.querySelector("#set-refresh") as HTMLElement).onclick = () => { models = null; drawModels(); void fetchList(true); };
  };

  return { draw, show(focus?: "key", note?: string) { root.hidden = false; draw(focus, note); }, hide() { root.hidden = true; } };
}
