// Test helper: press chords by PHYSICAL key as a Dvorak (or QWERTY) typist would. page.keyboard.press sends the QWERTY
// character for a code, so for Dvorak this goes through CDP with code and key differing, like a real keyboard.
const DV = { KeyQ: "'", KeyW: ",", KeyE: ".", KeyR: "p", KeyT: "y", KeyY: "f", KeyU: "g", KeyI: "c", KeyO: "r", KeyP: "l", BracketLeft: "/", BracketRight: "=",
  KeyA: "a", KeyS: "o", KeyD: "e", KeyF: "u", KeyG: "i", KeyH: "d", KeyJ: "h", KeyK: "t", KeyL: "n", Semicolon: "s", Quote: "-",
  KeyZ: ";", KeyX: "q", KeyC: "j", KeyV: "k", KeyB: "x", KeyN: "b", KeyM: "m", Comma: "w", Period: "v", Slash: "z", Minus: "[", Equal: "]" };
const QP = { Semicolon: ";", Comma: ",", Period: ".", Slash: "/", Quote: "'", BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=" };
const ch = (code, layout) => (layout === "dvorak" && DV[code]) || (code.startsWith("Key") ? code[3].toLowerCase() : QP[code] ?? code);
export const codeFor = (char, layout) => { for (const c of [...Object.keys(DV), ...Object.keys(QP), ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((l) => "Key" + l)]) if (ch(c, layout) === char) return c; return null; };
const NAMED = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, ArrowLeft: 37, ArrowRight: 39, ArrowUp: 38, ArrowDown: 40, F11: 122, Home: 36, End: 35 };
const sessions = new WeakMap();
async function cdp(page) { if (!sessions.has(page)) sessions.set(page, await page.context().newCDPSession(page)); return sessions.get(page); }

/** chord("C-h") on a Dvorak keyboard presses the key that makes h there (physical J) with Ctrl. Names: C- M- S- prefixes, then a character or a key name. */
export async function chord(page, spec, layout = "dvorak") {
  const m = /^((?:[CMS]-)*)(.*)$/.exec(spec);
  const mods = m[1]; let key = m[2];
  const modifiers = (mods.includes("M") ? 1 : 0) | (mods.includes("C") ? 2 : 0) | (mods.includes("S") ? 8 : 0);
  let code, vk;
  if (NAMED[key]) { code = key; vk = NAMED[key]; }
  else { code = codeFor(key.toLowerCase(), layout); if (!code) throw new Error("no key makes " + key + " on " + layout); vk = key.toUpperCase().charCodeAt(0); }
  const shownKey = mods.includes("S") && key.length === 1 ? key.toUpperCase() : key;
  const s = await cdp(page);
  const ev = { modifiers, key: shownKey, code, windowsVirtualKeyCode: vk };
  await s.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...ev });
  await s.send("Input.dispatchKeyEvent", { type: "keyUp", ...ev });
}
/** A sequence such as "C-e C-a" on the layout. */
export async function chords(page, seq, layout = "dvorak") { for (const c of seq.split(" ")) await chord(page, c, layout); }
