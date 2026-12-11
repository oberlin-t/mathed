// Phone mode: an on-screen keyboard for phones and tablets. Every key feeds the editor's own command path
// (Editor.typeText / Editor.pressKey), so fractions, scripts, limits and prose behave exactly as with a
// physical keyboard. Layers: abc (letters), math (digits, operators, templates), Greek.
import { EditorView } from "@codemirror/view";
import type { Editor } from "./editor";
import { inkState } from "./ink";
import { ls } from "./storage";

type Alt = { l: string; t: string };
type Key = {
  l: string;            // label (HTML, trusted constants only)
  t?: string;           // text typed, character by character
  a?: string;           // action name instead of text
  w?: number;           // relative width
  cls?: string;
  alt?: Alt[];          // long-press alternatives
  rep?: boolean;        // auto-repeat when held
  title?: string;
  letter?: string;      // a letter key (shift applies)
};

const sup = (s: string) => `x<sup>${s}</sup>`;
const sub = (s: string) => `x<sub>${s}</sub>`;
const FRAC = `<span class="pk-fr"><i></i><b></b><i></i></span>`;

const GREEK_LOW: [string, string][] = [
  ["α", "alpha"], ["β", "beta"], ["γ", "gamma"], ["δ", "delta"], ["ε", "epsilon"], ["ζ", "zeta"], ["η", "eta"], ["θ", "theta"],
  ["ι", "iota"], ["κ", "kappa"], ["λ", "lambda"], ["μ", "mu"], ["ν", "nu"], ["ξ", "xi"], ["π", "pi"], ["ρ", "rho"],
  ["σ", "sigma"], ["τ", "tau"], ["υ", "upsilon"], ["φ", "phi"], ["χ", "chi"], ["ψ", "psi"], ["ω", "omega"],
];
const GREEK_UP: [string, string][] = [
  ["Γ", "Gamma"], ["Δ", "Delta"], ["Θ", "Theta"], ["Λ", "Lambda"], ["Ξ", "Xi"], ["Π", "Pi"], ["Σ", "Sigma"],
  ["Υ", "Upsilon"], ["Φ", "Phi"], ["Ψ", "Psi"], ["Ω", "Omega"],
];
// letter -> Greek name (lowercase, capital or none)
const LETTER_GREEK: Record<string, [string, string, string?, string?]> = {
  a: ["α", "alpha"], b: ["β", "beta"], c: ["χ", "chi"], d: ["δ", "delta", "Δ", "Delta"], e: ["ε", "epsilon"], f: ["φ", "phi", "Φ", "Phi"],
  g: ["γ", "gamma", "Γ", "Gamma"], h: ["η", "eta"], i: ["ι", "iota"], k: ["κ", "kappa"], l: ["λ", "lambda", "Λ", "Lambda"],
  m: ["μ", "mu"], n: ["ν", "nu"], o: ["ω", "omega", "Ω", "Omega"], p: ["π", "pi", "Π", "Pi"], q: ["θ", "theta", "Θ", "Theta"],
  r: ["ρ", "rho"], s: ["σ", "sigma", "Σ", "Sigma"], t: ["τ", "tau"], u: ["υ", "upsilon", "Υ", "Upsilon"], x: ["ξ", "xi", "Ξ", "Xi"],
  y: ["ψ", "psi", "Ψ", "Psi"], z: ["ζ", "zeta"], w: ["ω", "omega", "Ω", "Omega"],
};

const k = (l: string, t?: string, more: Partial<Key> = {}): Key => ({ l, t: t ?? l, ...more });
const act = (l: string, a: string, more: Partial<Key> = {}): Key => ({ l, a, cls: "fn", ...more });

const QWERTY = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

function letterKey(c: string, shift: boolean): Key {
  const g = LETTER_GREEK[c];
  const alt: Alt[] = [];
  if (g) {
    if (shift && g[2]) alt.push({ l: g[2], t: g[3]! });
    else alt.push({ l: g[0], t: g[1] });
    if (!shift && g[2]) alt.push({ l: g[2], t: g[3]! });
  }
  return { l: shift ? c.toUpperCase() : c, t: shift ? c.toUpperCase() : c, letter: c, alt };
}

const A = (l: string, t: string): Alt => ({ l, t });

const STRIP: Key[] = [
  act("&#x21B6;", "undo", { title: "Undo" }), act("&#x21B7;", "redo", { title: "Redo" }),
  act("&#x25C0;", "left", { rep: true, title: "Left" }), act("&#x25B6;", "right", { rep: true, title: "Right" }),
  act("&#x25B2;", "up", { rep: true, title: "Up" }), act("&#x25BC;", "down", { rep: true, title: "Down" }),
  act("Tab", "tab", { title: "Next slot" }), act("Raw", "raw", { title: "Show the source of this line" }),
  act("AI", "ai", { title: "AI: simplify the selection or the line" }), act("Img", "image", { title: "Insert a picture" }), act("Ink", "ink", { title: "Let a finger draw. A stylus always draws. Draw must be on." }),
  act("&#x2304;", "hide", { title: "Hide the keyboard" }),
];

function abcRows(shift: boolean): Key[][] {
  const r1 = [...QWERTY[0]].map((c) => letterKey(c, shift));
  const r2 = [...QWERTY[1]].map((c) => letterKey(c, shift));
  const r3 = [...QWERTY[2]].map((c) => letterKey(c, shift));
  return [
    r1, r2,
    [act("&#x21E7;", "shift", { w: 1.5, cls: "fn shift" }), ...r3, act("&#x232B;", "backspace", { w: 1.5, rep: true, title: "Backspace" })],
    [act("123", "layer:math", { w: 1.6 }), act("&alpha;&beta;", "layer:greek", { w: 1.4, title: "Greek letters" }),
      k(",", ",", { alt: [A(";", ";"), A(":", ":")] }), { l: "space", t: " ", w: 3.4, cls: "space" }, k(".", ".", { alt: [A("&hellip;", "..."), A("&#x22EF;", "dots.h")] }),
      act("&#x21B5;", "enter", { w: 1.5, title: "New line" })],
  ];
}

function mathRows(wide = false): Key[][] {
  const digits = [..."1234567890"].map((c) => k(c, c, { cls: "num" }));
  return [
    digits,
    [
      k("+", "+", { alt: [A("&plusmn;", "+-"), A("&#x2295;", "plus.circle")] }),
      k("&minus;", "-", { alt: [A("&#x2213;", "-+"), A("&rarr;", "->")] }),
      k("=", "=", { alt: [A("&ne;", "!="), A("&asymp;", "approx"), A("&equiv;", "equiv"), A("&prop;", "prop")] }),
      k("&times;", "*", { alt: [A("&middot;", "dot"), A("&times;", "times"), A("&#x2218;", "compose")] }),
      k(FRAC, "/", { cls: "tpl", title: "Fraction", alt: [A("&divide;", "div")] }),
      k(sup("n"), "^", { cls: "tpl", title: "Superscript", alt: [A("x&sup2;", "^2"), A("x<sup>-1</sup>", "^(-1)"), A("x<sup>T</sup>", "^T")] }),
      k(sub("n"), "_", { cls: "tpl", title: "Subscript", alt: [A("x<sub>i</sub>", "_i"), A("x<sub>0</sub>", "_0")] }),
      k("(", "(", { alt: [A("[", "["), A("{", "{")] }),
      k(")", ")", { alt: [A("]", "]"), A("}", "}")] }),
      k(",", ",", { alt: [A(";", ";"), A("|", "|")] }),
    ],
    [
      k(".", ".", { alt: [A("&hellip;", "..."), A("&#x22EF;", "dots.h")] }),
      k("&lt;", "<", { alt: [A("&le;", "<="), A("&#x226A;", "<<")] }),
      k("&gt;", ">", { alt: [A("&ge;", ">="), A("&#x226B;", ">>")] }),
      k("!", "!", { alt: [A("&ne;", "!=")] }),
      k("&rarr;", "->", { alt: [A("&rArr;", "=>"), A("&larr;", "<-"), A("&hArr;", "<=>"), A("&#x21A6;", "|->")] }),
      k("&le;", "<="), k("&ge;", ">="), k("&ne;", "!="),
      k("&infin;", "oo", { alt: [A("&empty;", "emptyset")] }),
      k("&part;", "partial", { alt: [A("&nabla;", "nabla"), A("d", "dif ")] }),
    ],
    [
      k("&radic;", "sqrt(", { cls: "tpl", alt: [A("<sup>n</sup>&radic;", "root(")] }),
      k("&sum;", "sum_", { cls: "tpl", alt: [A("&prod;", "product_")] }),
      k("&int;", "integral_", { cls: "tpl" }),
      k("lim", "lim_", { cls: "tpl" }),
      k("<span class=\"pk-bin\">(<span><i>n</i><i>k</i></span>)</span>", "binom(", { cls: "tpl", title: "Binomial" }),
      act("Home", "home", { rep: false }), act("End", "end"),
      act("&#x232B;", "backspace", { w: 1.5, rep: true, title: "Backspace" }),
    ],
    [act("abc", "layer:abc", { w: 1.6 }), act("&alpha;&beta;", "layer:greek", { w: 1.4 }), { l: "space", t: " ", w: 4, cls: "space" }, act("&#x21B5;", "enter", { w: 1.6, title: "New line" })],
  ].filter((_, i, a) => !(wide && i === a.length - 1)).map((r, i, a) => (wide && i === a.length - 1 ? [...r.slice(0, 5), act("&alpha;&beta;", "layer:greek", { title: "Greek letters" }), ...r.slice(5)] : r));
}

function greekRows(caps: boolean): Key[][] {
  const list = caps ? GREEK_UP : GREEK_LOW;
  const keys = list.map(([l, n]) => k(l, n, { cls: "gr", title: n }));
  const rows: Key[][] = [keys.slice(0, 8), keys.slice(8, 16)];
  const last = keys.slice(16);
  rows.push([act("&#x21E7;", "gcaps", { w: 1.5, cls: caps ? "fn shift on" : "fn shift" }), ...last, act("&#x232B;", "backspace", { w: 1.5, rep: true, title: "Backspace" })]);
  rows.push([act("abc", "layer:abc", { w: 1.6 }), act("123", "layer:math", { w: 1.4 }), { l: "space", t: " ", w: 3.4, cls: "space" }, act("&#x21B5;", "enter", { w: 1.5, title: "New line" })]);
  return rows;
}

export type Phone = { isOn(): boolean; enable(): void; disable(): void; show(): void; hideKeyboard(): void };

export function createPhone(editor: Editor, root: HTMLElement, fab: HTMLElement, onChange: (on: boolean) => void): Phone {
  const LS = "mathed-web:doc:phone";
  let on = false;
  let shift: 0 | 1 | 2 = 0;      // off, one-shot, caps lock
  let gcaps = false;
  let layer: "abc" | "math" | "greek" = "abc";
  let wide = false;
  let hidden = false;
  let lastShift = 0;

  const stripEl = document.createElement("div"); stripEl.className = "pk-strip";
  const mainEl = document.createElement("div"); mainEl.className = "pk-main";
  root.append(stripEl, mainEl);
  const popup = document.createElement("div"); popup.className = "pk-pop"; popup.hidden = true;
  root.append(popup);

  const keyEl = (key: Key): HTMLElement => {
    const b = document.createElement("div");
    b.className = "pk-key " + (key.cls ?? "");
    if (key.letter) b.classList.add("letter");
    b.style.flexGrow = String(key.w ?? 1);
    b.innerHTML = key.l === "space" ? "" : `<span>${key.l}</span>`;
    if (key.title) b.title = key.title;
    if (key.alt?.length) b.dataset.alt = "1";
    b.dataset.k = key.a ?? key.t ?? "";
    (b as any)._key = key;
    if (key.a === "shift") { if (shift) b.classList.add("on"); if (shift === 2) b.classList.add("caps"); }
    if (key.a === "gcaps" && gcaps) b.classList.add("on");
    if (key.a === "ink" && inkState.finger) b.classList.add("on");
    return b;
  };
  const rowsEl = (rows: Key[][]) => {
    const f = document.createDocumentFragment();
    for (const r of rows) {
      const d = document.createElement("div"); d.className = "pk-row";
      for (const key of r) d.append(keyEl(key));
      f.append(d);
    }
    return f;
  };
  const panelEl = (l: "abc" | "math" | "greek") => {
    const p = document.createElement("div"); p.className = "pk-panel pk-" + l;
    p.append(rowsEl(l === "abc" ? abcRows(shift > 0) : l === "math" ? mathRows(wide) : greekRows(gcaps)));
    return p;
  };
  const stripRow = () => { const d = document.createElement("div"); d.className = "pk-row"; for (const key of STRIP) d.append(keyEl(key)); return d; };

  let lastWide: boolean | null = null;
  const render = () => {
    wide = innerWidth >= 700;
    root.classList.toggle("wide", wide);
    stripEl.replaceChildren(stripRow());
    mainEl.replaceChildren();
    if (wide) {
      // abc and math side by side; the right panel switches between math and Greek
      mainEl.append(panelEl("abc"));
      mainEl.append(panelEl(layer === "greek" ? "greek" : "math"));
    } else mainEl.append(panelEl(layer));
    lastWide = wide;
  };

  inkState.listeners.push(() => { if (on && !hidden) render(); });
  const run = (key: Key, alt?: Alt) => {
    editor.view.contentDOM.focus({ preventScroll: true });
    if (alt) { editor.typeText(alt.t); return; }
    if (key.a) {
      const a = key.a;
      if (a.startsWith("layer:")) { layer = a.slice(6) as any; render(); return; }
      if (a === "shift") {
        const now = Date.now();
        if (shift === 2) shift = 0; else if (shift === 1 && now - lastShift < 450) shift = 2; else shift = shift ? 0 : 1;
        lastShift = now; render(); return;
      }
      if (a === "gcaps") { gcaps = !gcaps; render(); return; }
      if (a === "hide") { hideKeyboard(); return; }
      editor.pressKey(a);
      return;
    }
    if (key.t !== undefined) {
      editor.typeText(key.t);
      if (key.letter && shift === 1) { shift = 0; render(); }
    }
  };

  // ---- pointer handling ----
  type P = { el: HTMLElement; key: Key; timer: number; rep: number; fired: boolean; popped: boolean; x: number; y: number };
  const pts = new Map<number, P>();
  const clearP = (p: P) => { clearTimeout(p.timer); clearInterval(p.rep); p.el.classList.remove("down"); };
  const closePopup = () => { popup.hidden = true; popup.replaceChildren(); };
  const openPopup = (p: P) => {
    const key = p.key;
    popup.replaceChildren();
    for (const alt of key.alt!) {
      const d = document.createElement("div"); d.className = "pk-key pk-alt"; d.innerHTML = `<span>${alt.l}</span>`; d.dataset.k = alt.t;
      (d as any)._alt = alt; (d as any)._key = key;
      popup.append(d);
    }
    popup.hidden = false;
    const r = p.el.getBoundingClientRect(), rr = root.getBoundingClientRect();
    const pw = popup.offsetWidth;
    let left = r.left + r.width / 2 - pw / 2 - rr.left;
    left = Math.max(2, Math.min(left, rr.width - pw - 2));
    popup.style.left = left + "px";
    popup.style.bottom = (rr.bottom - r.top + 6) + "px";
  };
  const altAt = (x: number, y: number): HTMLElement | null => {
    const el = document.elementFromPoint(x, y)?.closest?.(".pk-alt") as HTMLElement | null;
    return el && popup.contains(el) ? el : null;
  };

  root.addEventListener("pointerdown", (e) => {
    const target = e.target as HTMLElement;
    const alt = target.closest?.(".pk-alt") as HTMLElement | null;
    e.preventDefault(); // keeps focus in the editor, no text selection, no compatibility mouse events
    if (alt) { alt.classList.add("down"); return; }
    if (!popup.hidden) closePopup();
    const el = target.closest?.(".pk-key") as HTMLElement | null;
    if (!el) return;
    const key: Key = (el as any)._key;
    const p: P = { el, key, timer: 0, rep: 0, fired: false, popped: false, x: e.clientX, y: e.clientY };
    pts.set(e.pointerId, p);
    el.classList.add("down");
    if (key.rep) {
      p.fired = true;
      run(key);
      p.timer = window.setTimeout(() => { p.rep = window.setInterval(() => run(key), 55); }, 420);
    } else if (key.alt?.length) {
      p.timer = window.setTimeout(() => { p.popped = true; openPopup(p); }, 380);
    }
  });
  root.addEventListener("pointermove", (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    if (p.popped) {
      for (const a of popup.querySelectorAll(".pk-alt")) a.classList.remove("down");
      altAt(e.clientX, e.clientY)?.classList.add("down");
      return;
    }
    const r = p.el.getBoundingClientRect();
    if (e.clientX < r.left - 8 || e.clientX > r.right + 8 || e.clientY < r.top - 8 || e.clientY > r.bottom + 8) {
      clearP(p); pts.delete(e.pointerId);
    }
  });
  const up = (e: PointerEvent, cancel: boolean) => {
    const p = pts.get(e.pointerId);
    if (!p) {
      // a tap on a popup entry (popup left open after a long press)
      if (!cancel) {
        const alt = (e.target as HTMLElement).closest?.(".pk-alt") as HTMLElement | null;
        if (alt) { const a = (alt as any)._alt as Alt; closePopup(); run((alt as any)._key, a); }
      }
      return;
    }
    pts.delete(e.pointerId);
    const wasDown = p.el.isConnected;
    clearP(p);
    if (cancel) { if (p.popped) closePopup(); return; }
    if (p.popped) {
      const alt = altAt(e.clientX, e.clientY);
      if (alt) { closePopup(); run(p.key, (alt as any)._alt); }
      // otherwise the popup stays open until a tap picks an entry or elsewhere
      return;
    }
    if (p.fired || !wasDown) return;
    run(p.key);
  };
  root.addEventListener("pointerup", (e) => up(e, false));
  root.addEventListener("pointercancel", (e) => up(e, true));
  root.addEventListener("contextmenu", (e) => e.preventDefault());
  document.addEventListener("pointerdown", (e) => { if (!popup.hidden && !(e.target as HTMLElement).closest?.(".pk-pop")) closePopup(); }, true);

  // ---- docking ----
  const reveal = () => {
    requestAnimationFrame(() => {
      const view = editor.view;
      view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: "nearest", yMargin: 24 }) });
    });
  };
  const apply = () => {
    document.body.classList.toggle("phone", on);
    document.body.classList.toggle("pk-hidden", on && hidden);
    root.hidden = !on || hidden;
    fab.hidden = !on || !hidden;
    editor.setPhoneInput(on);
    if (on && !hidden) render();
    onChange(on);
    reveal();
  };
  const hideKeyboard = () => { hidden = true; apply(); };
  const show = () => { hidden = false; apply(); editor.view.contentDOM.focus({ preventScroll: true }); };
  fab.addEventListener("pointerdown", (e) => { e.preventDefault(); });
  fab.addEventListener("pointerup", (e) => { e.preventDefault(); show(); });
  fab.addEventListener("click", (e) => { if (e.detail === 0) show(); }); // keyboard or script activation

  // Pinch zoom (visualViewport.scale != 1) is a pure magnifier: it shrinks vv.height and fires a vv resize, but the
  // layout viewport is unchanged. Only a change of the layout-sized height (vv.height * scale: the keyboard or the
  // browser bars) or of the layout width counts, so a pinch neither re-lays-out nor scrolls the caret into view.
  let lastKey = "";
  const relayout = () => {
    if (!on || hidden) return;
    const vv = window.visualViewport;
    const key = Math.round((vv ? vv.height * vv.scale : innerHeight)) + "x" + innerWidth;
    if (key === lastKey) return;
    lastKey = key;
    const w = innerWidth >= 700;
    if (w !== lastWide) render();
    // the visual viewport shrinks when a system keyboard or browser bars appear: keep the caret line visible
    document.documentElement.style.setProperty("--vvh", (vv ? vv.height * vv.scale : innerHeight) + "px");
    reveal();
  };
  window.addEventListener("resize", relayout);
  window.visualViewport?.addEventListener("resize", relayout);
  window.addEventListener("orientationchange", () => setTimeout(relayout, 200));

  return {
    isOn: () => on,
    enable() { on = true; hidden = false; ls.set(LS, "1"); apply(); },
    disable() { on = false; ls.set(LS, "0"); closePopup(); apply(); },
    show, hideKeyboard,
  };
}

export const phoneRemembered = () => ls.get("mathed-web:doc:phone") === "1";
export const phoneDeclined = () => ls.get("mathed-web:doc:phone") === "0";
