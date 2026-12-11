// The user's keyboard layout, and the labels that follow from it. The home-row keymap is positional (see keymaps.ts), so the
// layout only changes how keys are NAMED for the user: in help, hints and the tutorial. QWERTY and Dvorak (US) are known.
import { COMMANDS, KEYMAPS, KeymapName, BROWSER_RESERVED, POSITIONAL } from "./keymaps";
import { KEY } from "./docs";
import { ls } from "./storage";

export type Layout = "qwerty" | "dvorak";
export type LayoutPref = "auto" | Layout;

/** The character each physical key makes on US Dvorak. QWERTY is the key's own name. */
const DVORAK: Record<string, string> = {
  KeyQ: "'", KeyW: ",", KeyE: ".", KeyR: "p", KeyT: "y", KeyY: "f", KeyU: "g", KeyI: "c", KeyO: "r", KeyP: "l",
  BracketLeft: "/", BracketRight: "=", Backslash: "\\",
  KeyA: "a", KeyS: "o", KeyD: "e", KeyF: "u", KeyG: "i", KeyH: "d", KeyJ: "h", KeyK: "t", KeyL: "n", Semicolon: "s", Quote: "-",
  KeyZ: ";", KeyX: "q", KeyC: "j", KeyV: "k", KeyB: "x", KeyN: "b", KeyM: "m", Comma: "w", Period: "v", Slash: "z",
  Minus: "[", Equal: "]", Backquote: "`",
};
const QWERTY_PUNCT: Record<string, string> = {
  Semicolon: ";", Comma: ",", Period: ".", Slash: "/", Quote: "'", BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Backslash: "\\", Backquote: "`",
};

/** The character on physical key CODE in LAYOUT. */
export function charOf(code: string, layout: Layout): string {
  if (layout === "dvorak" && DVORAK[code]) return DVORAK[code];
  if (/^Key[A-Z]$/.test(code)) return code[3].toLowerCase();
  return QWERTY_PUNCT[code] ?? code;
}
/** The physical key that makes CHAR in LAYOUT, if any. */
export function codeOf(char: string, layout: Layout): string | null {
  for (const code of Object.keys(DVORAK)) if (charOf(code, layout) === char) return code;
  return null;
}

// ---- the choice ----

const LS = KEY + ":layout";
let detected: Layout = "qwerty";
export const layoutPref = (): LayoutPref => { const v = ls.get(LS); return v === "qwerty" || v === "dvorak" ? v : "auto"; };
export const currentLayout = (): Layout => { const p = layoutPref(); return p === "auto" ? detected : p; };
export const layoutListeners: (() => void)[] = [];
export function setLayoutPref(p: LayoutPref) {
  if (p === "auto") ls.remove(LS); else ls.set(LS, p);
  for (const f of layoutListeners) f();
}
/** Ask the browser (Chromium has the Keyboard Map API) which character the key at QWERTY J makes. */
export async function detectLayout(): Promise<Layout> {
  try {
    const map = await (navigator as any).keyboard?.getLayoutMap?.();
    if (map && map.get("KeyJ") === "h" && map.get("KeyK") === "t") detected = "dvorak";
  } catch { /* no map: stay with QWERTY */ }
  for (const f of layoutListeners) f();
  return detected;
}
export const detectedLayout = () => detected;

// ---- labels ----

/** "C-S-KeyJ" as the user sees it: "C-S-j" on QWERTY, "C-S-h" on Dvorak. Character names are left as they are. */
export function chordLabel(name: string, layout: Layout = currentLayout()): string {
  const m = /^((?:[CMS]-)*)(.*)$/.exec(name)!;
  return m[1] + (POSITIONAL.test(m[2]) ? charOf(m[2], layout) : m[2]);
}
/** The reverse: a label such as "C-S-h" typed in LAYOUT, as a keymap name ("C-S-KeyJ"), or null when no key makes it. */
export function chordName(label: string, layout: Layout = currentLayout()): string | null {
  const m = /^((?:[CMS]-)*)(.*)$/.exec(label)!;
  if (m[2].length !== 1) return label;           // Backspace, F11, Enter ...
  const code = codeOf(m[2], layout);
  return code ? m[1] + code : label;
};

/** Commands for which the first chord is skipped when it is a key the browser keeps (redo has a second chord for that). */
const AVOID_RESERVED = new Set(["redo"]);

/** The chords of a command in a keymap, in table order, as keymap names. Leader chords have the prefix in front. */
function names(cmd: string, map: KeymapName): string[] {
  const km = KEYMAPS[map];
  const out: string[] = [];
  for (const [k, c] of Object.entries(km.keys)) if (c === cmd) out.push(k);
  if (km.prefix) for (const [k, c] of Object.entries(km.leader)) if (c === cmd) out.push(km.prefix + " " + k);
  return out;
}
const labelOfSeq = (seq: string, layout: Layout) => seq.split(" ").map((n) => chordLabel(n, layout)).join(" ");

/** The browser-reserved chords (C-t ...) among labels. */
export const isReserved = (label: string) => BROWSER_RESERVED.includes(label);

/** The key chord of a command as the user sees it in their layout, e.g. "C-h" on Dvorak and "C-j" on QWERTY for left.
 * Several chords: the first one, or on a layout where it is a browser key, the first that is not. */
export function label(cmd: string, map: KeymapName = "home", layout: Layout = currentLayout()): string {
  const all = names(cmd, map).map((n) => labelOfSeq(n, layout));
  if (!all.length) return "";
  if (AVOID_RESERVED.has(cmd)) return all.find((l) => !isReserved(l)) ?? all[0];
  return all[0];
}

/** The text of the prefix chord in the layout ("C-e" on Dvorak, "C-d" on QWERTY). */
export const prefixLabel = (map: KeymapName = "home", layout: Layout = currentLayout()) => { const p = KEYMAPS[map].prefix; return p ? chordLabel(p, layout) : ""; };

/** The primary chord of every command that has one, in the layout: the chords the status hint checks. */
export function primaryChords(layout: Layout = currentLayout()): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const c of Object.values(KEYMAPS.home.keys)) if (c !== "prefix" && !seen.has(c)) { seen.add(c); out.push(label(c, "home", layout)); }
  return out;
}
/** Chords of the home-row keymap that the browser keeps for itself in LAYOUT. Empty on QWERTY. */
export function reservedHits(layout: Layout = currentLayout()): string[] {
  return primaryChords(layout).filter(isReserved);
}

/** Help lines: chord, command, description. */
export function helpLines(name: KeymapName, layout: Layout = currentLayout()): string[] {
  const km = KEYMAPS[name];
  const out: string[] = [];
  const lab = (n: string) => (name === "home" ? chordLabel(n, layout) : n);
  for (const [k, c] of Object.entries(km.keys)) if (c !== "prefix") out.push(`${lab(k)}\t${c}\t${COMMANDS[c]}`);
  for (const [k, c] of Object.entries(km.leader)) out.push(`${km.prefix ? lab(km.prefix) : ""} ${lab(k)}\t${c}\t${COMMANDS[c]}`);
  return out;
}

/** What a user of the home-row keys needs to know about keys that the browser keeps. It matches the code: BROWSER_RESERVED,
 * the Keyboard Lock call in main.ts (fullscreen plus keyboard.lock(), Chromium only) and the Alt+Shift keys in the home keymap. */
export const BROWSER_NOTE =
  "Browsers keep some Ctrl shortcuts for themselves: Ctrl+T, Ctrl+N, Ctrl+W and their Shift versions. A web page cannot take them. " +
  "On QWERTY, the home-row keys work in every browser. " +
  "On Dvorak, down and up are Ctrl+T and Ctrl+N, so the browser keeps them. " +
  "In Chrome, Edge and Brave, focus mode locks the keyboard, and then mathed gets every key. " +
  "Firefox and Safari have no keyboard lock. There, use Alt+Shift with the down and up keys.";
