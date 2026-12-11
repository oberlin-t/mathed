// Phone mode: an on-screen keyboard for phones and tablets. Every key feeds the editor's own command path
// (Editor.typeText / Editor.pressKey), so fractions, scripts, limits and prose behave exactly as with a
// physical keyboard. Layers: abc (letters with ^ and _, for prose), math (a number pad and the common math entries),
// func (functions and templates, opened from the math pad) and Greek. The caret line picks the layer: abc on a prose
// line, the math pad on a math line. A layer chosen by hand stays until the caret reaches a line of the other kind.
import { EditorView } from "@codemirror/view";
import type { Editor } from "./editor";
import { inkState } from "./ink";
import { ls } from "./storage";
import { lineKind } from "../core";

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
  act("AI", "ai", { title: "AI. Simplify the selection or the line" }), act("Img", "image", { title: "Insert a picture" }), act("Ink", "ink", { title: "Let a finger draw. A stylus always draws. Draw must be on." }),
  act("&#x2304;", "hide", { title: "Hide the keyboard" }),
];

function abcRows(shift: boolean, wide = false): Key[][] {
  const r1 = [...QWERTY[0]].map((c) => letterKey(c, shift));
  const r2 = [...QWERTY[1]].map((c) => letterKey(c, shift));
  const r3 = [...QWERTY[2]].map((c) => letterKey(c, shift));
  const comma = k(",", ",", { alt: [A(";", ";"), A(":", ":"), A("?", "?"), A("!", "!")] });
  const sp = (w: number): Key => ({ l: "space", t: " ", w, cls: "space" });
  const caret = k("^", "^", { cls: "tpl", title: "Superscript", alt: [A("x<sup>2</sup>", "^2"), A("x<sup>-1</sup>", "^(-1)"), A("x<sup>T</sup>", "^T")] });
  const under = k("_", "_", { cls: "tpl", title: "Subscript", alt: [A("x<sub>i</sub>", "_i"), A("x<sub>0</sub>", "_0"), A("x<sub>1</sub>", "_1")] });
  const dot = k(".", ".", { alt: [A("&hellip;", "..."), A("&#x22EF;", "dots.h")] });
  const enter = act("&#x21B5;", "enter", { w: 1.3, title: "New line" });
  return [
    r1, r2,
    [act("&#x21E7;", "shift", { w: 1.5, cls: "fn shift" }), ...r3, act("&#x232B;", "backspace", { w: 1.5, rep: true, title: "Backspace" })],
    wide
      ? [act("&alpha;&beta;", "layer:greek", { w: 1.3, title: "Greek letters" }), comma, caret, sp(2.6), under, dot, enter]
      : [act("123", "layer:math", { w: 1.3, title: "Math pad" }), act("&alpha;&beta;", "layer:greek", { w: 1.2, title: "Greek letters" }),
        comma, caret, sp(2.4), under, dot, enter],
  ];
}

const bsp = () => act("&#x232B;", "backspace", { w: 1.5, rep: true, title: "Backspace" });
const ent = (w = 1.5) => act("&#x21B5;", "enter", { w, title: "New line" });

// The math pad: the common entries on the left, a number pad with the operators on the right.
function padRows(wide = false): Key[][] {
  const n = (c: string, more: Partial<Key> = {}) => k(c, c, { cls: "num", ...more });
  const sep = (key: Key): Key => ({ ...key, cls: ((key.cls ?? "") + " sep").trim() });
  const rows: Key[][] = [
    [
      k("x"), k("y"), k("&pi;", "pi", { title: "pi" }), k("e"),
      act("f(x)", "layer:func", { cls: "fn tpl", title: "Functions and templates" }),
      sep(n("7")), n("8"), n("9"),
      sep(k("&divide;", "div", { cls: "op", title: "Divide sign", alt: [A("&#x2215;", "slash")] })),
    ],
    [
      k(sup("2"), "^2", { cls: "tpl", title: "Square", alt: [A(sup("3"), "^3"), A("x<sup>-1</sup>", "^(-1)"), A(sup("T"), "^T")] }),
      k(sup("n"), "^", { cls: "tpl", title: "Superscript", alt: [A("x<sup>-1</sup>", "^(-1)"), A(sup("T"), "^T"), A("x<sup>n+1</sup>", "^(n+1)")] }),
      k(sub("n"), "_", { cls: "tpl", title: "Subscript", alt: [A("x<sub>i</sub>", "_i"), A("x<sub>0</sub>", "_0"), A("x<sub>1</sub>", "_1"), A("x<sub>i+1</sub>", "_(i+1)")] }),
      k(FRAC, "/", { cls: "tpl", title: "Fraction" }),
      k("&radic;", "sqrt(", { cls: "tpl", title: "Square root", alt: [A("<sup>n</sup>&radic;", "root(")] }),
      sep(n("4")), n("5"), n("6"),
      sep(k("&times;", "*", { cls: "op", alt: [A("&middot;", "dot"), A("&times;", "times"), A("&#x2218;", "compose")] })),
    ],
    [
      k("(", "(", { alt: [A("[", "["), A("{", "{")] }),
      k(")", ")", { alt: [A("]", "]"), A("}", "}")] }),
      k("|x|", "abs(", { cls: "tpl", title: "Absolute value", alt: [A("&#x2016;x&#x2016;", "norm("), A("&lfloor;x&rfloor;", "floor("), A("&lceil;x&rceil;", "ceil(")] }),
      k("&lt;", "<", { alt: [A("&#x226A;", "<<")] }),
      k("&gt;", ">", { alt: [A("&#x226B;", ">>")] }),
      sep(n("1")), n("2"), n("3"),
      sep(k("&minus;", "-", { cls: "op", alt: [A("&plusmn;", "+-"), A("&#x2213;", "-+"), A("&rarr;", "->")] })),
    ],
    [
      k("&le;", "<="), k("&ge;", ">="),
      act("&#x25C0;", "left", { rep: true, title: "Left" }), act("&#x25B6;", "right", { rep: true, title: "Right" }),
      act("Tab", "tab", { title: "Next slot" }),
      sep(n("0")), n(".", { alt: [A("&hellip;", "..."), A("&#x22EF;", "dots.h")] }),
      k("=", "=", { cls: "num", alt: [A("&ne;", "!="), A("&asymp;", "approx"), A("&equiv;", "equiv"), A("&prop;", "prop")] }),
      sep(k("+", "+", { cls: "op", alt: [A("&plusmn;", "+-"), A("&#x2295;", "plus.circle")] })),
    ],
  ];
  if (!wide) rows.push([
    act("abc", "layer:abc", { w: 1.5, title: "Letters" }), act("&alpha;&beta;", "layer:greek", { w: 1.5, title: "Greek letters" }),
    k(",", ",", { alt: [A(";", ";"), A("|", "|")] }), { l: "space", t: " ", w: 2, cls: "space" }, bsp(), ent(),
  ]);
  return rows;
}

// Functions and templates, opened by the func key. Everything the old math layer typed is here or on the pad.
function funcRows(wide = false): Key[][] {
  const fnk = (name: string, alt: Alt[] = []) => k(name, name + "(", { cls: "fnname", alt });
  const rows: Key[][] = [
    [fnk("sin", [A("sinh", "sinh("), A("arcsin", "arcsin(")]), fnk("cos", [A("cosh", "cosh("), A("arccos", "arccos(")]), fnk("tan", [A("tanh", "tanh("), A("arctan", "arctan(")]),
      fnk("ln"), fnk("log", [A("log<sub>b</sub>", "log_")]), fnk("exp")],
    [fnk("arcsin"), fnk("arccos"), fnk("arctan"), fnk("sinh"), fnk("cosh"), fnk("tanh")],
    [
      k("&sum;", "sum_", { cls: "tpl", title: "Sum", alt: [A("&prod;", "product_")] }),
      k("&prod;", "product_", { cls: "tpl", title: "Product" }),
      k("&int;", "integral_", { cls: "tpl", title: "Integral", alt: [A("&#x222C;", "integral.double_"), A("&#x222E;", "integral.cont_")] }),
      k("lim", "lim_", { cls: "tpl", title: "Limit" }),
      k("<span class=\"pk-bin\">(<span><i>n</i><i>k</i></span>)</span>", "binom(", { cls: "tpl", title: "Binomial" }),
      k("<sup>n</sup>&radic;", "root(", { cls: "tpl", title: "Nth root" }),
    ],
    [
      k("&part;", "partial", { alt: [A("&nabla;", "nabla"), A("d", "dif ")] }),
      k("&infin;", "oo", { alt: [A("&empty;", "emptyset")] }),
      k("&nabla;", "nabla"), k("!", "!", { alt: [A("&ne;", "!=")] }),
      k("&rarr;", "->", { alt: [A("&rArr;", "=>"), A("&larr;", "<-"), A("&hArr;", "<=>"), A("&#x21A6;", "|->")] }),
      k("&ne;", "!="),
    ],
  ];
  const last: Key[] = [act("123", "layer:math", { w: 1.6, title: "Back to the math pad" }), k("&asymp;", "approx"), act("Home", "home"), act("End", "end")];
  if (!wide) last.push(bsp(), ent(1.2));
  rows.push(last);
  return rows;
}

function greekRows(caps: boolean, wide = false): Key[][] {
  const list = caps ? GREEK_UP : GREEK_LOW;
  const keys = list.map(([l, n]) => k(l, n, { cls: "gr", title: n }));
  const rows: Key[][] = [keys.slice(0, 8), keys.slice(8, 16)];
  const last = keys.slice(16);
  rows.push([act("&#x21E7;", "gcaps", { w: 1.5, cls: caps ? "fn shift on" : "fn shift" }), ...last, act("&#x232B;", "backspace", { w: 1.5, rep: true, title: "Backspace" })]);
  rows.push([act("abc", "layer:abc", { w: 1.6 }), act("123", "layer:math", { w: 1.4 }), { l: "space", t: " ", w: 3.4, cls: "space" }, act("&#x21B5;", "enter", { w: 1.5, title: "New line" })]);
  if (wide) rows[rows.length - 1].shift();
  return rows;
}

export type Phone = { isOn(): boolean; enable(): void; disable(): void; show(): void; hideKeyboard(): void };

export function createPhone(editor: Editor, root: HTMLElement, fab: HTMLElement, onChange: (on: boolean) => void): Phone {
  const LS = "mathed-web:doc:phone";
  let on = false;
  let shift: 0 | 1 | 2 = 0;      // off, one-shot, caps lock
  let gcaps = false;
  type Layer = "abc" | "math" | "func" | "greek";
  let layer: Layer = "math";
  let lastKind: Layer | "" = "";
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
  const panelEl = (l: Layer) => {
    const p = document.createElement("div"); p.className = "pk-panel pk-" + l;
    p.append(rowsEl(l === "abc" ? abcRows(shift > 0, wide) : l === "math" ? padRows(wide) : l === "func" ? funcRows(wide) : greekRows(gcaps, wide)));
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
      // abc and the math pad side by side; the right panel switches between the pad, functions and Greek
      mainEl.append(panelEl("abc"));
      mainEl.append(panelEl(layer === "greek" || layer === "func" ? layer : "math"));
    } else mainEl.append(panelEl(layer));
    lastWide = wide;
  };

  inkState.listeners.push(() => { if (on && !hidden) render(); });
  const run = (key: Key, alt?: Alt) => {
    editor.view.contentDOM.focus({ preventScroll: true });
    if (alt) { editor.typeText(alt.t); return; }
    if (key.a) {
      const a = key.a;
      if (a.startsWith("layer:")) { layer = a.slice(6) as Layer; render(); return; }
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

  // ---- automatic layer: abc on a prose line, the math pad on a math line ----
  // Only a change of the caret line's kind picks a layer, so a layer chosen by hand stays while the caret moves between
  // lines of one kind. An empty line is a math line; typing "> " turns it into a prose line and switches to abc then.
  const kindOfLine = (text: string): Layer => (lineKind(text) !== "math" || text.startsWith("> ") || text.startsWith(">> ") ? "abc" : "math");
  const followCaret = () => {
    if (!on) return;
    const st = editor.view.state;
    const kind = kindOfLine(st.doc.lineAt(st.selection.main.head).text);
    if (kind === lastKind) return;
    lastKind = kind;
    if (innerWidth >= 700) return; // both layouts are on screen in the wide variant
    if (layer !== kind) { layer = kind; if (!hidden) render(); }
  };
  editor.onCaret(followCaret);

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
    lastKind = ""; followCaret();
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
