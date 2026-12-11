// The CodeMirror 6 editor: the document text is the source of truth. Each math or prose line
// that is not edited raw is replaced by a widget showing the typeset SVG, like the Emacs
// overlays; the caret is drawn into the picture at the marker of the current column.
import {
  Annotation, Compartment, EditorSelection, EditorState, Prec, RangeSetBuilder, StateEffect, StateField, Text,
  Transaction, TransactionSpec,
} from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, WidgetType, drawSelection, keymap } from "@codemirror/view";
import { history, historyKeymap, defaultKeymap, undo, redo } from "@codemirror/commands";
import type { KeyBinding } from "@codemirror/view";
import { KEYMAPS, KeymapName, keyName, keyNames } from "./keymaps";
import { chordLabel } from "./kblayout";
import { vim } from "@replit/codemirror-vim";
import {
  Buf, Meta, Session, punctLeave, letIndexOfError, backward, body, bestMark, caretStops, caretXY, colAtPoint, deleteBackward, deleteForward, forward,
  gutter, ghostAtPoint, forwardCommit, nextSlot, isBlank, lineKind, markAt, mathedInsert, opts, otherFracSlot, preamble, prose, scriptDepth, selectionRects,
  setUserNames, snap, state as coreState,
} from "../core";
import { Render, RenderService } from "./render";
import { inkExtensions, inkField, inkState, setInk, createInkLayer, withInk, extractInk, strokesFor, replaceInk, Stroke } from "./ink";
import { imageListeners, imageUrl, parseImageLine } from "./images";

export const EM_PX = 17;                      // buffer text size
export const SCALE = 1.35;                    // mathed-scale
export let PX_PER_PT = (SCALE * EM_PX) / opts.size; // mathed--px-per-pt (changes with zoom)
let zoomLevel = 1;
const MAX_WIDTH = 450;                        // mathed-max-width

// ---- shared services -----------------------------------------------------------

export const store = new RenderService();

/** Typing latency samples: keypress -> new SVG on screen (ms). */
export const latency = { samples: [] as number[], dom: [] as number[], compile: [] as number[], listeners: [] as (() => void)[] };
const liveT0 = new Map<string, number>(); // src -> keypress time, until painted

export function latencyStats() {
  const s = [...latency.samples].sort((a, b) => a - b);
  const q = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN);
  return { n: s.length, median: q(0.5), p95: q(0.95), max: s[s.length - 1] ?? NaN };
}

function painted(src: string) {
  const t0 = liveT0.get(src);
  if (t0 === undefined) return;
  liveT0.delete(src);
  const tDom = performance.now() - t0;
  latency.dom.push(tDom);
  requestAnimationFrame(() => {
    const total = performance.now() - t0;
    latency.samples.push(total);
    const r = store.get(src);
    if (r && r.ok) latency.compile.push(r.render.compileMs);
    console.log(`[mathed] key->svg ${total.toFixed(1)} ms (dom ${tDom.toFixed(1)}, typst ${r && r.ok ? r.render.compileMs.toFixed(1) + "+" + r.render.svgMs.toFixed(1) : "cached"})`);
    latency.listeners.forEach((f) => f());
  });
}

// ---- document info: #let lines ----------------------------------------------------

const LET_RE = /^#let[ \t]+([\p{L}_][\p{L}\p{Nd}_-]*).*$/u;
/** #let lines the compiler rejected (text -> error). They are left out of every line's preamble, and the error is shown on
 * the #let line only, as mathed--note-bad-let does. An edited #let is a different text, so it gets another chance. */
export const badLets = new Map<string, string>();
let badVersion = 0;
let onBadLet: () => void = () => {};
type Info = { lets: string; names: string[]; bv: number };
function scanLets(doc: Text): Info {
  const names: string[] = [], lines: string[] = [];
  for (let n = 1; n <= doc.lines; n++) {
    const t = doc.line(n).text;
    const m = LET_RE.exec(t);
    if (m) { names.push(m[1]); if (!badLets.has(t)) lines.push(t); }
  }
  names.reverse(); // mathed--lets pushes, so the elisp list is reversed
  return { lets: lines.join("\n"), names, bv: badVersion };
}
const infoField = StateField.define<Info>({
  create: (s) => { const i = scanLets(s.doc); setUserNames(i.names); return i; },
  update(v, tr) {
    if (!tr.docChanged && v.bv === badVersion) return v;
    const i = scanLets(tr.newDoc);
    if (i.lets === v.lets) return { ...v, bv: badVersion };
    setUserNames(i.names);
    return i;
  },
});

// ---- text properties (mathed-slash, ...) as one flag per document character ---------------

export const setFlags = StateEffect.define<{ from: number; flags: number[] }>();
export const flagsField = StateField.define<number[]>({
  create: (s) => new Array(s.doc.length).fill(0),
  update(f, tr) {
    if (tr.docChanged) {
      const out: number[] = [];
      let pos = 0;
      tr.changes.iterChanges((fa, ta, _fb, _tb, ins) => {
        for (; pos < fa; pos++) out.push(f[pos]);
        for (let i = 0; i < ins.length; i++) out.push(0);
        pos = ta;
      });
      for (; pos < f.length; pos++) out.push(f[pos]);
      f = out;
    }
    for (const e of tr.effects) if (e.is(setFlags)) {
      f = f.slice();
      e.value.flags.forEach((v, i) => { f[e.value.from + i] = v; });
    }
    return f;
  },
});

// ---- raw toggle -----------------------------------------------------------------

export const toggleRawLine = StateEffect.define<null>();
export const toggleRawAll = StateEffect.define<null>();
type Raw = { pos: number | null; all: boolean };
const rawField = StateField.define<Raw>({
  create: () => ({ pos: null, all: false }),
  update(v, tr) {
    let { pos, all } = v;
    if (pos !== null) pos = tr.changes.mapPos(pos, -1);
    const headLine = tr.state.doc.lineAt(tr.state.selection.main.head).from;
    for (const e of tr.effects) {
      if (e.is(toggleRawLine)) pos = pos === null ? headLine : null;
      if (e.is(toggleRawAll)) all = !all;
    }
    if (pos !== null && tr.state.doc.lineAt(pos).from !== headLine) pos = null; // leaving the line ends raw
    return pos === v.pos && all === v.all ? v : { pos, all };
  },
});

export const renderBump = StateEffect.define<null>();

// ---- the region an AI request was made for (the markers of mathed--ai-run), kept through edits ----
export type AiMarks = { beg: number; end: number } | null;
export const setAiMarks = StateEffect.define<AiMarks>();
export const aiMarksField = StateField.define<AiMarks>({
  create: () => null,
  update(v, tr) {
    if (v && tr.docChanged) v = { beg: tr.changes.mapPos(v.beg, -1), end: tr.changes.mapPos(v.end, 1) };
    for (const e of tr.effects) if (e.is(setAiMarks)) v = e.value;
    return v;
  },
});
/** True while an AI request runs or its result is shown: Escape and C-g then cancel or dismiss it. */
export const aiState = { active: false };
export const mathedMove = Annotation.define<boolean>();

// ---- sources -----------------------------------------------------------------

let widthPt = MAX_WIDTH;
/** Wrap width in pt for a text column of px pixels: the picture is the block plus a 2pt margin on each side, and the
 * gutter hangs left of the column, so nothing sticks out to the right. */
export function setWidthFromPx(px: number) {
  // at least one 20 pt step, so a narrow column (phone, high zoom) wraps prose to its real width instead of overflowing it
  const w = 20 * Math.max(1, Math.floor((px - 4 * PX_PER_PT) / PX_PER_PT / 20));
  widthPt = Math.min(w, MAX_WIDTH);
  coreState.width = widthPt;
}
/** The left strip of every picture hangs out of the text column: keep the content padding at least that wide (CSS --gut). */
export function syncGutter() {
  document.documentElement.style.setProperty("--gut", gutter() * PX_PER_PT + 2 * PX_PER_PT + 2 + "px");
}
/** Pixel width of the text column (the editor's content box, as limited by the CSS max-width). */
export function columnPx(parent: HTMLElement): number {
  // not the content's own width: wide pictures stretch it, which would feed back into the wrap width
  const c = parent.querySelector<HTMLElement>(".cm-content");
  const cs = c && getComputedStyle(c);
  const pad = cs ? parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) : 64;
  const max = cs && cs.maxWidth.endsWith("px") ? parseFloat(cs.maxWidth) : 56 * 16;
  return Math.min(parent.clientWidth, max) - pad;
}
coreState.width = widthPt;

const srcMemo = new Map<string, string>();
/** The typst document of a line: mathed--preamble + mathed--body. */
export function srcFor(line: string, lets: string): string {
  const k = line + "\0" + lets + "\0" + (prose(line) ? widthPt : "") + "\0" + JSON.stringify(opts);
  let s = srcMemo.get(k);
  if (s === undefined) {
    s = preamble(lets) + body(line) + "\n";
    if (srcMemo.size > 5000) srcMemo.clear();
    srcMemo.set(k, s);
  }
  return s;
}
/** mathed--lets of the document: the #let lines. */
export const docLets = (st: EditorState) => st.field(infoField).lets;
function metaFor(view: EditorView | EditorState, line: string): Meta | undefined {
  const st = view instanceof EditorView ? view.state : view;
  const r = store.get(srcFor(line, st.field(infoField).lets));
  return r && r.ok ? r.render.meta : undefined;
}

// ---- widgets ------------------------------------------------------------------

const CARET_COLOR = "#fabd2f";
const SEL_COLOR = "#458588";

class LineWidget extends WidgetType {
  constructor(
    readonly src: string, readonly line: string, readonly from: number, readonly col: number | null,
    readonly sel: [number, number] | null, readonly isProse: boolean,
    readonly res: ReturnType<RenderService["get"]>, readonly scale = PX_PER_PT,
  ) { super(); }

  eq(o: LineWidget) {
    return o.src === this.src && o.line === this.line && o.from === this.from && o.col === this.col &&
      o.isProse === this.isProse && o.res === this.res && o.scale === this.scale &&
      (o.sel === this.sel || (!!o.sel && !!this.sel && o.sel[0] === this.sel[0] && o.sel[1] === this.sel[1]));
  }
  toDOM() {
    const dom = document.createElement("span");
    dom.className = "ml-line";
    dom.contentEditable = "false";
    dom.innerHTML = '<span class="ml-pic"></span>';
    this.paint(dom);
    return dom;
  }
  updateDOM(dom: HTMLElement) {
    this.paint(dom);
    return true;
  }
  ignoreEvent() { return false; }

  private paint(dom: HTMLElement) {
    dom.dataset.from = String(this.from);
    // the picture has a left strip for the hanging > marker: pull it out so the first glyph sits at the text column
    dom.style.marginLeft = -(gutter() + 2) * PX_PER_PT + "px"; // 2pt: the page's left margin in preamble
    const pic = dom.firstElementChild as HTMLElement;
    const res = this.res;
    if (res && res.ok) {
      const r: Render = res.render;
      if (pic.dataset.id !== r.id + "@" + PX_PER_PT) {
        pic.innerHTML = r.svg;
        pic.dataset.id = r.id + "@" + PX_PER_PT;
        const svg = pic.firstElementChild as SVGElement;
        pic.style.width = r.meta.w * PX_PER_PT + "px";
        pic.style.height = r.meta.h * PX_PER_PT + "px";
        svg.setAttribute("width", String(r.meta.w * PX_PER_PT));
        svg.setAttribute("height", String(r.meta.h * PX_PER_PT));
        pic.className = "ml-pic";
      }
      // selection and caret overlays (mathed--image draws these into the SVG)
      pic.querySelectorAll(".ml-sel, .ml-caret").forEach((n) => n.remove());
      const meta = r.meta;
      if (this.sel) {
        const [rb, re] = this.sel;
        const eol = this.from + this.line.length;
        const c0 = Math.max(0, rb - this.from), c1 = Math.min(this.line.length, re - this.from);
        for (const [x, y, w, h] of selectionRects(meta, this.line, c0, c1, rb <= this.from, re >= eol, this.isProse, opts.size)) {
          const d = document.createElement("span");
          d.className = "ml-sel";
          d.style.cssText = `left:${x * PX_PER_PT}px;top:${y * PX_PER_PT}px;width:${w * PX_PER_PT}px;height:${h * PX_PER_PT}px`;
          pic.appendChild(d);
        }
      }
      if (this.col !== null && !this.sel) {
        const xy = caretXY(meta, this.line, this.col);
        if (xy) {
          const size = opts.size * Math.pow(0.72, scriptDepth(this.line, this.col));
          const d = document.createElement("span");
          d.className = "ml-caret";
          d.style.cssText = `left:${xy[0] * PX_PER_PT - 1}px;top:${(xy[1] - 0.8 * size) * PX_PER_PT}px;height:${1.04 * size * PX_PER_PT}px`;
          pic.appendChild(d);
        }
      }
      painted(this.src);
    } else if (res && !res.ok) {
      // does not compile: keep the last picture if there is one, else show the source in red
      pic.querySelectorAll(".ml-sel, .ml-caret, .ml-tcaret").forEach((n) => n.remove());   // never a caret left from the last good picture
      if (!pic.dataset.id) {
        pic.className = "ml-pic ml-fail";
        const c = this.col === null ? -1 : Math.max(0, Math.min(this.line.length, this.col));
        if (c < 0) pic.textContent = this.line;
        else {
          // the source as text, with a caret at the column
          pic.textContent = "";
          pic.append(this.line.slice(0, c));
          const d = document.createElement("span"); d.className = "ml-tcaret"; pic.append(d, this.line.slice(c));
        }
      } else {
        pic.classList.add("ml-err");
        if (this.col !== null) {
          // the picture is the old one: the caret stands at its right edge, where the typing goes
          const d = document.createElement("span");
          d.className = "ml-caret";
          const h = Math.max(pic.offsetHeight, 1.2 * opts.size * PX_PER_PT);
          d.style.cssText = `left:${pic.offsetWidth - 1}px;top:0px;height:${h}px`;
          pic.appendChild(d);
        }
      }
      window.dispatchEvent(new CustomEvent("mathed-error", { detail: { line: this.line, error: res.error } }));
    } else if (!pic.dataset.id) {
      // waiting for the first picture
      pic.textContent = this.line;
      pic.className = "ml-pic ml-pending";
    }
  }
}

/** A picture line (#image("img:ID", width: N%)): the picture, or a placeholder when this browser does not have it. */
class ImageWidget extends WidgetType {
  constructor(readonly id: string, readonly pct: number | null, readonly from: number, readonly url: string | undefined, readonly block: boolean) { super(); }
  eq(o: ImageWidget) { return o.id === this.id && o.pct === this.pct && o.from === this.from && o.url === this.url && o.block === this.block; }
  toDOM() {
    const d = document.createElement(this.block ? "div" : "span");
    d.className = "ml-img" + (this.block ? " ml-img-prev" : "");
    d.contentEditable = "false";
    d.dataset.from = String(this.from);
    if (this.pct) d.style.width = this.pct + "%";
    if (this.url) {
      const img = document.createElement("img");
      img.src = this.url; img.draggable = false; img.alt = "";
      d.appendChild(img);
    } else {
      d.classList.add("ml-img-missing");
      d.textContent = `Picture ${this.id} is not in this browser`;
      d.style.width = "";
    }
    return d;
  }
  ignoreEvent() { return false; }
}

/** The caret on an empty line, as mathed--show-line's "|" before-string. */
class EmptyCaret extends WidgetType {
  eq() { return true; }
  toDOM() { const s = document.createElement("span"); s.className = "ml-empty-caret"; return s; }
}

function buildDecorations(state: EditorState): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const doc = state.doc;
  const sel = state.selection.main;
  const headLine = doc.lineAt(sel.head).number;
  const { lets } = state.field(infoField);
  const raw = state.field(rawField);
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text;
    const kind = lineKind(text);
    if (kind === "code") {
      if (badLets.has(text)) { b.add(line.from, line.from, Decoration.line({ class: "ml-code ml-fail", attributes: { title: "does not compile: " + badLets.get(text) } })); continue; }
      const im = parseImageLine(text);
      if (im) {
        const here = n === headLine, isRaw = raw.all || raw.pos === line.from;
        const url = imageUrl(im.id);
        b.add(line.from, line.from, Decoration.line({ class: "ml-code" + (here || isRaw ? "" : " ml-imgline") }));
        if (here || isRaw) b.add(line.to, line.to, Decoration.widget({ widget: new ImageWidget(im.id, im.pct, line.from, url, true), block: true, side: 1 }));
        else b.add(line.from, line.to, Decoration.replace({ widget: new ImageWidget(im.id, im.pct, line.from, url, false) }));
        continue;
      }
    }
    if (kind !== "math") { b.add(line.from, line.from, Decoration.line({ class: `ml-${kind}` })); continue; }
    const isRaw = raw.all || (raw.pos !== null && raw.pos === line.from);
    if (text === "") {
      // a raw empty line has the native cursor already: two carets otherwise
      if (isRaw) b.add(line.from, line.from, Decoration.line({ class: "ml-rawline" }));
      else if (n === headLine) b.add(line.from, line.from, Decoration.widget({ widget: new EmptyCaret(), side: -1 }));
      continue;
    }
    if (isBlank(text) || raw.all || (raw.pos !== null && raw.pos === line.from)) {
      b.add(line.from, line.from, Decoration.line({ class: "ml-rawline" }));
      continue;
    }
    let src: string;
    try { src = srcFor(text, lets); } catch { b.add(line.from, line.from, Decoration.line({ class: "ml-fail" })); continue; }
    const isProse = !!prose(text);
    let res = store.get(src);
    if (!res) { void store.request(src, n === headLine ? 10 : 0); res = store.get(src); }
    if (res && !res.ok && res.errLine !== undefined && lets) {
      // an error inside the #let part of the preamble: that #let is the culprit, not this line
      const idx = letIndexOfError(lets, res.errLine);
      const bad = idx === null ? undefined : lets.split("\n")[idx];
      if (bad !== undefined && !badLets.has(bad)) { badLets.set(bad, res.error); badVersion++; setTimeout(() => onBadLet(), 0); }
    }
    const selHere = !sel.empty && sel.from <= line.to && sel.to >= line.from ? ([sel.from, sel.to] as [number, number]) : null;
    const col = n === headLine ? sel.head - line.from : null;
    b.add(line.from, line.to, Decoration.replace({ widget: new LineWidget(src, text, line.from, col, selHere, isProse, res) }));
  }
  return b.finish();
}

const decoField = StateField.define<DecorationSet>({
  create: (s) => buildDecorations(s),
  update(v, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(renderBump) || e.is(toggleRawAll) || e.is(toggleRawLine)) ||
        tr.state.field(rawField) !== tr.startState.field(rawField)) return buildDecorations(tr.state);
    return v;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---- commands ---------------------------------------------------------------

let lastVertical = false;
let goalX: number | undefined;

/** The Buf of the main cursor's line, with its text properties. */
function lineBuf(state: EditorState, pos: number) {
  const line = state.doc.lineAt(pos);
  const flags = state.field(flagsField).slice(line.from, line.to);
  return { line, buf: new Buf(line.text, pos - line.from, flags) };
}

/** Run an editing command of the core on the cursor's line and dispatch the result as one transaction. */
function editLine(view: EditorView, run: (b: Buf, s: Session) => "join" | void, userEvent: string, plain = false): boolean {
  const st = view.state;
  let sel = st.selection.main;
  // a selection over several lines is deleted first
  if (!sel.empty && st.doc.lineAt(sel.from).number !== st.doc.lineAt(sel.to).number) {
    view.dispatch({ changes: { from: sel.from, to: sel.to }, selection: { anchor: sel.from }, userEvent: "delete.selection", annotations: mathedMove.of(true) });
    if (userEvent === "delete") return true;
    return editLine(view, run, userEvent, plain);
  }
  const { line, buf } = lineBuf(st, sel.head);
  const session = new Session(buf);
  session.markStart();
  const t0 = performance.now();
  const before = buf.text;
  const r = run(buf, session);
  if (r === "join") return joinLines(view, userEvent);
  const specs = diffLine(line.from, before, buf, st);
  specs.userEvent = userEvent;
  specs.annotations = mathedMove.of(true);
  specs.scrollIntoView = true;
  // Keypress time: the picture of the new line state is "key->svg" latency.
  const lets = st.field(infoField).lets;
  if (lineKind(buf.text) === "math" && buf.text.trim() && !plain) liveT0.set(srcFor(buf.text, lets), t0);
  view.dispatch(specs);
  // drop the compile that is now outdated (keep the new one at top priority)
  return true;
}

function diffLine(lineFrom: number, before: string, b: Buf, st: EditorState): TransactionSpec & { userEvent?: string } {
  const after = b.text;
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let s = 0;
  while (s < before.length - p && s < after.length - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  const spec: any = {
    selection: EditorSelection.cursor(lineFrom + b.point),
    effects: [setFlags.of({ from: lineFrom, flags: b.flags })],
  };
  if (p !== before.length || p !== after.length) {
    spec.changes = { from: lineFrom + p, to: lineFrom + before.length - s, insert: after.slice(p, after.length - s) };
  }
  return spec;
}

/** Backspace at the start of a line, Delete at its end: join with the neighbouring line. */
function joinLines(view: EditorView, event: string): boolean {
  const st = view.state;
  const head = st.selection.main.head;
  const line = st.doc.lineAt(head);
  let from: number, to: number;
  if (head === line.from) { if (line.number === 1) return true; from = line.from - 1; to = line.from; }
  else { if (line.number === st.doc.lines) return true; from = line.to; to = line.to + 1; }
  view.dispatch({ changes: { from, to }, selection: { anchor: from }, userEvent: event, annotations: mathedMove.of(true), scrollIntoView: true });
  return true;
}

function plainLine(view: EditorView) {
  const st = view.state;
  const line = st.doc.lineAt(st.selection.main.head);
  return lineKind(line.text) !== "math" || st.field(rawField).all || st.field(rawField).pos === line.from;
}

function typeChar(view: EditorView, c: string): boolean {
  const st = view.state;
  const sel = st.selection.main;
  if (plainLine(view)) {
    view.dispatch(st.replaceSelection(c), { scrollIntoView: true, userEvent: "input.type", annotations: mathedMove.of(true) });
    return true;
  }
  const line = st.doc.lineAt(sel.head);
  const oneLine = !sel.empty && sel.to <= line.to && sel.from >= line.from;
  return editLine(view, (b, s) => {
    mathedInsert(b, c, oneLine ? { b: sel.from - line.from, e: sel.to - line.from } : null);
    s.postCommand();
    // a one-line region: the buffer point was the head; fine
  }, "input.type");
}

function moveTo(view: EditorView, pos: number, extend: boolean) {
  const st = view.state;
  const sel = st.selection.main;
  view.dispatch({
    selection: extend ? EditorSelection.range(sel.anchor, pos) : EditorSelection.cursor(pos),
    scrollIntoView: true, userEvent: "select", annotations: mathedMove.of(true),
  });
  return true;
}

function horizontal(view: EditorView, dir: 1 | -1, extend: boolean): boolean {
  const st = view.state;
  const sel = st.selection.main;
  if (!sel.empty && !extend) return moveTo(view, dir > 0 ? sel.to : sel.from, false);
  const { line, buf } = lineBuf(st, sel.head);
  // Right at a ghost closer makes it real and steps past it
  if (dir > 0 && !extend && opts.ghosts && ghostAtPoint(buf)) return editLine(view, (b, s) => { forwardCommit(b); s.postCommand(); }, "input");
  const r = dir > 0 ? forward(buf) : backward(buf);
  if (r === "next-line") { if (line.number < st.doc.lines) return moveTo(view, line.to + 1, extend); return true; }
  if (r === "prev-line") { if (line.number > 1) { const pl = st.doc.line(line.number - 1); return moveTo(view, pl.to, extend); } return true; }
  return moveTo(view, line.from + buf.point, extend);
}

/** mathed--vertical: by what is on screen: denominator to numerator, out of a superscript, then the next line. */
function vertical(view: EditorView, dir: 1 | -1, extend: boolean): boolean {
  const st = view.state;
  const sel = st.selection.main;
  const line = st.doc.lineAt(sel.head);
  const col = sel.head - line.from;
  const math = lineKind(line.text) === "math" && !plainLine(view);
  const meta = math ? metaFor(st, line.text) : undefined;
  const here = meta && markAt(meta, col);
  if (!lastVertical) goalX = here ? here[1] : undefined;
  const gx = goalX;
  const other = meta ? otherFracSlot(line.text, col, dir) : null;
  let inside: ReturnType<typeof bestMark>;
  if (here && gx !== undefined) {
    inside = bestMark(meta!.marks.filter((m) => other ? other[0] <= m[0] && m[0] <= other[1]
      : dir < 0 ? m[2] < here[2] - 1.5 : m[2] > here[2] + 1.5),
      (m) => Math.abs(m[1] - gx) + 0.5 * Math.abs(m[2] - here[2]));
    if (inside && !other && inside[2] === here[2]) inside = undefined;
  }
  lastVertical = true;
  if (inside) return moveTo(view, line.from + inside[0], extend);
  const nl = line.number + dir;
  if (nl < 1 || nl > st.doc.lines) return true;
  const l2 = st.doc.line(nl);
  const meta2 = lineKind(l2.text) === "math" ? metaFor(st, l2.text) : undefined;
  if (meta2 && gx !== undefined) {
    const h = meta2.h;
    const m = bestMark(meta2.marks, (mk) => Math.abs(mk[1] - gx) + 0.3 * (dir > 0 ? mk[2] : h - mk[2]));
    if (m) return moveTo(view, l2.from + m[0], extend);
  }
  let c2 = Math.min(l2.length, here ? here[0] : col);
  if (lineKind(l2.text) === "math") {
    const stops = caretStops(l2.text);
    c2 = stops.reduce((a, c) => (Math.abs(a - c2) <= Math.abs(c - c2) ? a : c), 0);
  }
  return moveTo(view, l2.from + c2, extend);
}

function homeEnd(view: EditorView, end: boolean, extend: boolean) {
  const st = view.state;
  const line = st.doc.lineAt(st.selection.main.head);
  let col = end ? line.length : 0;
  if (lineKind(line.text) === "math" && !plainLine(view)) {
    // the first or last caret stop: after the "> " of a prose line, as in Emacs
    const s = caretStops(line.text);
    col = end ? s[s.length - 1] : s[0];
  }
  return moveTo(view, line.from + col, extend);
}

/** mathed-next-slot / mathed-previous-slot */
function slot(view: EditorView, dir: 1 | -1): boolean {
  const st = view.state;
  const line = st.doc.lineAt(st.selection.main.head);
  const text = line.text;
  let c = st.selection.main.head - line.from;
  if (dir > 0) {
    // mathed-next-slot (a ghost closer at the caret is committed first)
    if (st.selection.main.empty) return editLine(view, (b) => { nextSlot(b); }, "input");
    const m = /[,;)&]/.exec(text.slice(c));
    if (m) { c = c + m.index + 1; while (text[c] === " ") c++; } else c = text.length;
    const stops = caretStops(text);
    if (!stops.includes(c)) c = stops.find((p) => p > c) ?? text.length;
  } else {
    while (c > 0 && text[c - 1] === " ") c--;
    if (c > 0 && ",;(&".includes(text[c - 1])) c--;
    const i = Math.max(text.lastIndexOf(",", c - 1), text.lastIndexOf(";", c - 1), text.lastIndexOf("(", c - 1), text.lastIndexOf("&", c - 1));
    if (i >= 0) { c = i + 1; while (text[c] === " ") c++; } else c = 0;
  }
  return moveTo(view, line.from + c, false);
}

function backspace(view: EditorView, forwardDel: boolean): boolean {
  const st = view.state;
  const sel = st.selection.main;
  if (!sel.empty) {
    view.dispatch({ changes: { from: sel.from, to: sel.to }, selection: { anchor: sel.from }, userEvent: "delete.selection", scrollIntoView: true, annotations: mathedMove.of(true) });
    return true;
  }
  if (plainLine(view)) {
    const head = sel.head;
    const line = st.doc.lineAt(head);
    if (!forwardDel && head === line.from || forwardDel && head === line.to) return joinLines(view, "delete");
    const flags = lineBuf(st, head);
    return editLine(view, (b) => { if (forwardDel) b.deleteChar(1); else b.deleteChar(-1); }, "delete", true);
  }
  return editLine(view, (b, s) => {
    const r = forwardDel ? deleteForward(b) : deleteBackward(b);
    if (r === "join") return "join";
    s.postCommand();
  }, "delete");
}

/** Bracket depth of TEXT before column C, skipping "strings" (Emacs: parse-partial-sexp from the line start). */
function depthAt(text: string, c: number): number {
  let d = 0, str = false;
  for (let i = 0; i < c; i++) {
    const ch = text[i];
    if (str) { if (ch === "\\") i++; else if (ch === '"') str = false; }
    else if (ch === '"') str = true;
    else if ("([{".includes(ch)) d++;
    else if (")]}".includes(ch)) d = Math.max(0, d - 1);
  }
  return d;
}

/** mathed-newline: split the line, or, with the caret inside brackets on a math line, open a new line below
 * (a split there would leave both halves unbalanced, e.g. the closers of frac(1, n^(2|)) on a line of their own). */
function enter(view: EditorView): boolean {
  // as mathed-newline: punctuation that ends a one-symbol script or denominator (x_0. then Enter) moves out of the slot first
  {
    const s0 = view.state, h = s0.selection.main;
    if (h.empty && lineKind(s0.doc.lineAt(h.head).text) === "math" && !plainLine(view)) {
      editLine(view, (b) => { punctLeave(b); }, "input");
    }
  }
  const st = view.state, sel = st.selection.main;
  const line = st.doc.lineAt(sel.head);
  if (sel.empty && lineKind(line.text) === "math" && depthAt(line.text, sel.head - line.from) > 0) {
    view.dispatch({ changes: { from: line.to, insert: "\n" }, selection: { anchor: line.to + 1 }, scrollIntoView: true, userEvent: "input", annotations: mathedMove.of(true) });
    return true;
  }
  view.dispatch(st.replaceSelection("\n"), { scrollIntoView: true, userEvent: "input", annotations: mathedMove.of(true) });
  return true;
}


// ---- Emacs-style commands (keymaps.ts maps keys to these names) ----------------------

// A word is a run of letters and digits, as in mathed's Emacs syntax table (every operator, "_" and "'" are punctuation).
const WORD = /[\p{L}\p{N}]/u;
function wordTarget(text: string, c: number, dir: 1 | -1): number {
  if (dir > 0) {
    while (c < text.length && !WORD.test(text[c])) c++;
    while (c < text.length && WORD.test(text[c])) c++;
  } else {
    while (c > 0 && !WORD.test(text[c - 1])) c--;
    while (c > 0 && WORD.test(text[c - 1])) c--;
  }
  return c;
}

/** Nearest caret stop on a math line (mathed--snap, which Emacs runs after every command; a tie goes to the earlier stop). */
function snapNearest(text: string, c: number): number {
  if (lineKind(text) !== "math") return c;
  const stops = caretStops(text);
  return stops.includes(c) ? c : stops.reduce((a, s) => (Math.abs(a - c) <= Math.abs(s - c) ? a : s), stops[0]);
}

function snapCol(text: string, c: number, dir: 1 | -1): number {
  if (lineKind(text) !== "math") return c;
  const stops = caretStops(text);
  if (stops.includes(c)) return c;
  return dir > 0 ? (stops.find((s) => s >= c) ?? stops[stops.length - 1]) : ([...stops].reverse().find((s) => s <= c) ?? 0);
}

/** M-h / M-s: forward-word and backward-word of Emacs over the whole document (line breaks are skipped like any other
 * non-word character), then mathed's snap to the nearest caret stop. A name such as alpha or sin is one word; the letters
 * of xy are a word too, and the snap puts the caret on a stop. Fractions are not jumped as a whole: it goes word by word. */
function wordMove(view: EditorView, dir: 1 | -1, extend: boolean): boolean {
  const st = view.state;
  const doc = st.doc;
  let p = st.selection.main.head;
  if (dir > 0) {
    while (p < doc.length && !WORD.test(doc.sliceString(p, p + 1))) p++;
    while (p < doc.length && WORD.test(doc.sliceString(p, p + 1))) p++;
  } else {
    while (p > 0 && !WORD.test(doc.sliceString(p - 1, p))) p--;
    while (p > 0 && WORD.test(doc.sliceString(p - 1, p))) p--;
  }
  const line = doc.lineAt(p);
  return moveTo(view, line.from + snapNearest(line.text, p - line.from), extend);
}

function killWordBackward(view: EditorView): boolean {
  const st = view.state;
  const sel = st.selection.main;
  let from = sel.from;
  const to = sel.to;
  if (sel.empty) {
    const line = st.doc.lineAt(sel.head);
    if (sel.head === line.from) { if (line.number === 1) return true; from = line.from - 1; }
    else from = line.from + wordTarget(line.text, sel.head - line.from, -1);
  }
  const after = st.doc.sliceString(0, from) + st.doc.sliceString(to);
  const nl = Text.of(after.split("\n")).lineAt(from);
  view.dispatch({
    changes: { from, to }, selection: { anchor: nl.from + snapCol(nl.text, from - nl.from, -1) },
    userEvent: "delete.backward", scrollIntoView: true, annotations: mathedMove.of(true),
  });
  return true;
}

function killLine(view: EditorView): boolean {
  const st = view.state;
  const line = st.doc.lineAt(st.selection.main.head);
  let from = line.from, to = line.to + 1;
  if (line.number === st.doc.lines) { to = line.to; if (line.number > 1) from = line.from - 1; }
  view.dispatch({
    changes: { from, to }, selection: { anchor: from },
    userEvent: "delete.line", scrollIntoView: true, annotations: mathedMove.of(true),
  });
  return true;
}

function toggleComment(view: EditorView): boolean {
  const st = view.state;
  const sel = st.selection.main;
  const l1 = st.doc.lineAt(sel.from).number;
  let l2 = st.doc.lineAt(sel.to).number;
  if (!sel.empty && st.doc.line(l2).from === sel.to && l2 > l1) l2--;
  const lines = [];
  for (let n = l1; n <= l2; n++) lines.push(st.doc.line(n));
  const nonBlank = lines.filter((l) => l.text.trim() !== "");
  const allCommented = nonBlank.length > 0 && nonBlank.every((l) => /^[ \t]*\/\//.test(l.text));
  const changes = [];
  for (const l of nonBlank.length ? nonBlank : lines) {
    if (allCommented) {
      const m = /^([ \t]*)\/\/ ?/.exec(l.text)!;
      changes.push({ from: l.from + m[1].length, to: l.from + m[0].length });
    } else changes.push({ from: l.from + (/^[ \t]*/.exec(l.text)![0].length), insert: "// " });
  }
  view.dispatch({ changes, userEvent: "input.comment", annotations: mathedMove.of(true) });
  return true;
}

function pageMove(view: EditorView, dir: 1 | -1, extend: boolean, wasVertical: boolean): boolean {
  const per = view.contentHeight / Math.max(1, view.state.doc.lines);
  const n = Math.max(1, Math.floor(view.scrollDOM.clientHeight / Math.max(10, per)) - 1);
  lastVertical = wasVertical;
  for (let i = 0; i < n; i++) vertical(view, dir, extend);
  return true;
}

function setZoom(view: EditorView, z: number) {
  zoomLevel = Math.max(0.5, Math.min(3, z));
  PX_PER_PT = (SCALE * EM_PX * zoomLevel) / opts.size;
  document.documentElement.style.setProperty("--em", EM_PX * zoomLevel + "px");
  syncGutter();
  // the wrap width is in pt of the column: recompute it with the new scale
  const col = view.dom.parentElement ? columnPx(view.dom.parentElement) : 0;
  if (col > 0) setWidthFromPx(col);
  view.dispatch({ effects: renderBump.of(null) });
  view.requestMeasure();
  scrollCaretSoon(view);
}

let scrollT: number | undefined;
/** Scroll the caret into view once the pictures have been redrawn (zoom and resize change every line's height, and the
 * lines compile one after the other, so wait until the compile queue is empty). */
export function scrollCaretSoon(view: EditorView, tries = 0) {
  clearTimeout(scrollT);
  scrollT = window.setTimeout(() => {
    if (store.busy && tries < 60) { scrollCaretSoon(view, tries + 1); return; }
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: "nearest", x: "nearest", yMargin: 20, xMargin: 20 }) });
  }, tries ? 100 : 150);
}

function findText(view: EditorView, q: string, again: boolean): boolean {
  if (!q) return false;
  const doc = view.state.doc.toString();
  const sel = view.state.selection.main;
  const start = again ? (sel.empty ? sel.head : sel.to) : sel.from;
  const lc = doc.toLowerCase(), lq = q.toLowerCase();
  let i = lc.indexOf(lq, start);
  if (i < 0) i = lc.indexOf(lq, 0);
  if (i < 0) return false;
  view.dispatch({ selection: EditorSelection.range(i, i + q.length), scrollIntoView: true, annotations: mathedMove.of(true) });
  return true;
}

function gotoLine(view: EditorView, n: number): boolean {
  const st = view.state;
  if (!(n >= 1)) return false;
  const line = st.doc.line(Math.min(n, st.doc.lines));
  return moveTo(view, line.from, false);
}

function ui(cmd: string) { window.dispatchEvent(new CustomEvent("mathed-ui", { detail: { cmd } })); }

// ---- mouse ----------------------------------------------------------------------

function posFromPoint(view: EditorView, el: Element | null, x: number, y: number): number | null {
  const lineEl = el?.closest?.(".ml-line") as HTMLElement | null;
  if (lineEl) {
    const from = +lineEl.dataset.from!;
    const line = view.state.doc.lineAt(from);
    const meta = metaFor(view, line.text);
    const pic = lineEl.firstElementChild as HTMLElement;
    const r = pic.getBoundingClientRect();
    if (!meta) return line.to;
    const col = colAtPoint(meta, (x - r.left) / PX_PER_PT, (y - r.top) / PX_PER_PT);
    return col === undefined ? line.to : line.from + col;
  }
  const p = view.posAtCoords({ x, y });
  if (p === null) return null;
  const line = view.state.doc.lineAt(p);
  if (lineKind(line.text) !== "math" || plainLine(view)) return p;
  const stops = caretStops(line.text);
  const c = p - line.from;
  return line.from + stops.reduce((a, s) => (Math.abs(a - c) <= Math.abs(s - c) ? a : s), 0);
}

function mouseDown(view: EditorView, e: { button: number; target: EventTarget | null; clientX: number; clientY: number; shiftKey: boolean; preventDefault(): void }, drag = true): boolean {
  if (e.button !== 0) return false;
  const target = e.target as Element;
  const imgEl = target.closest?.(".ml-img") as HTMLElement | null;
  if (imgEl && imgEl.dataset.from) {  // a click on a picture puts the caret on its line, which shows the line as text
    const at = view.state.doc.lineAt(+imgEl.dataset.from);
    e.preventDefault(); view.focus();
    view.dispatch({ selection: { anchor: at.to }, userEvent: "select.pointer", annotations: mathedMove.of(true) });
    return true;
  }
  if (!target.closest(".ml-line")) return false; // raw text and gaps: CodeMirror's own handling plus the snap filter
  const pos = posFromPoint(view, target, e.clientX, e.clientY);
  if (pos === null) return false;
  e.preventDefault();
  lastVertical = false;
  const anchor = e.shiftKey ? view.state.selection.main.anchor : pos;
  view.dispatch({ selection: EditorSelection.range(anchor, pos), userEvent: "select.pointer", annotations: mathedMove.of(true) });
  view.focus();
  if (!drag) return true;
  const move = (ev: MouseEvent) => {
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    const p = posFromPoint(view, el, ev.clientX, ev.clientY);
    if (p !== null) view.dispatch({ selection: EditorSelection.range(anchor, p), annotations: mathedMove.of(true) });
  };
  const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
  return true;
}

// ---- selection snapping (mouse in raw areas, vim motions) -------------------------

const snapFilter = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged || tr.annotation(mathedMove)) return tr;
  let changed = false;
  const old = tr.startState.selection.main;
  const ranges = tr.selection.ranges.map((r) => {
    const doc = tr.newDoc;
    // Snap to a caret stop. A motion (vim's h l w ...) goes on in its own direction, so it
    // cannot get stuck on a column that is no stop; a click snaps to the nearest one.
    const snapPos = (pos: number, prev: number | null) => {
      const line = doc.lineAt(pos);
      if (lineKind(line.text) !== "math") return pos;
      const stops = caretStops(line.text);
      const c = pos - line.from;
      if (stops.includes(c)) return pos;
      changed = true;
      let to: number;
      if (prev !== null && tr.isUserEvent("select") === false && doc.lineAt(prev).number === line.number && prev - line.from !== c) {
        to = prev - line.from < c ? (stops.find((s) => s >= c) ?? stops[stops.length - 1]) : ([...stops].reverse().find((s) => s <= c) ?? 0);
      } else to = stops.reduce((a, s) => (Math.abs(a - c) <= Math.abs(s - c) ? a : s));
      return line.from + to;
    };
    return EditorSelection.range(snapPos(r.anchor, null), snapPos(r.head, r === tr.selection!.main ? old.head : null));
  });
  return changed ? [tr, { selection: EditorSelection.create(ranges, tr.selection!.mainIndex), sequential: false }] : tr;
});

// ---- the editor -----------------------------------------------------------------

/** CodeMirror's default keys without the ones that edit text in ways this editor does not model (they would change the
 * document behind the pictures or the ink): move or copy lines, blank line, indent, comment, select-syntax, matching
 * bracket, delete line, tab focus, line select and the emacs-style extras. Everything mathed defines itself is handled
 * before the keymap is consulted (keyHandler). */
const LEAKY = new Set(["Alt-ArrowUp", "Alt-ArrowDown", "Shift-Alt-ArrowUp", "Shift-Alt-ArrowDown", "Mod-Alt-ArrowUp", "Mod-Alt-ArrowDown", "Mod-Enter",
  "Mod-[", "Mod-]", "Mod-Alt-\\", "Mod-i", "Shift-Mod-k", "Shift-Mod-\\", "Mod-/", "Ctrl-m", "Shift-Alt-m", "Alt-A", "Ctrl-A", "Mod-u", "Alt-u", "Mod-Shift-u",
  "Alt-l", "Ctrl-l", "Ctrl-o", "Ctrl-t", "Ctrl-k", "Ctrl-Alt-h", "Ctrl-d", "Ctrl-h", "Ctrl-v"]);
const safeKeymap: KeyBinding[] = [...historyKeymap, ...defaultKeymap].filter(
  (b) => ![b.key, b.mac, b.linux, b.win].some((k) => k !== undefined && LEAKY.has(k)));

const imageFiles = (dt: DataTransfer | null): File[] => [...(dt?.files ?? [])].filter((f) => f.type.startsWith("image/"));
/** A dropped .math or text file opens as a document (main.ts listens for "mathed-open-file"), like File > Open. */
const textFile = (dt: DataTransfer | null): File | null => [...(dt?.files ?? [])].find((f) => /\.(math|txt)$/i.test(f.name) || f.type === "text/plain") ?? null;
function pictureFiles(e: Event, dt: DataTransfer | null): boolean {
  const files = imageFiles(dt);
  if (!files.length) {
    const f = e.type === "drop" ? textFile(dt) : null;
    if (!f) return false;
    e.preventDefault();
    window.dispatchEvent(new CustomEvent("mathed-open-file", { detail: { file: f } }));
    return true;
  }
  e.preventDefault();
  window.dispatchEvent(new CustomEvent("mathed-images", { detail: { files } }));
  return true;
}

export type Editor = {
  view: EditorView;
  setDoc(text: string): void;
  /** Scroll the caret into view once the pictures are redrawn (after a resize). */
  scrollToCaret(): void;
  /** The text of the document (no ink lines). */
  getDoc(): string;
  /** The text followed by one `// ink:` line per stroke: what is stored and downloaded. setDoc takes this form too. */
  getDocFull(): string;
  toggleRaw(): void;
  toggleRawAll(): void;
  setVim(on: boolean): void;
  setKeymap(name: KeymapName): void;
  runCommand(name: string): boolean;
  /** Type text as if its characters were pressed one by one (the on-screen keyboard uses this). */
  typeText(text: string): void;
  /** A non-printing key of the on-screen keyboard: backspace, delete, enter, tab, stab, left, right, up, down, home, end, undo, redo, raw. */
  pressKey(name: string): boolean;
  /** Phone mode: no system keyboard (inputmode none) while the on-screen keyboard is used. */
  setPhoneInput(on: boolean): void;
  /** Call f after every change of the selection or the text (the on-screen keyboard follows the caret line). */
  onCaret(f: () => void): void;
  find(q: string, again?: boolean): boolean;
  gotoLine(n: number): boolean;
  rerender(): void;
  /** Multiply the text zoom (Ctrl+wheel, Ctrl +/-); 1 = reset. */
  zoomBy(f: number): void;
  zoom(): number;
  aiMarks(): AiMarks;
  setAiMarks(m: AiMarks): void;
};

export function createEditor(parent: HTMLElement, initialFull: string, onChange: (doc: string) => void): Editor {
  const first = extractInk(initialFull);
  const initial = first.text;
  const vimComp = new Compartment();
  const histComp = new Compartment();
  const phoneComp = new Compartment();
  const caretCbs: (() => void)[] = [];

  let mapName: KeymapName = "home";
  let pending = false;
  let primaryText = "";   // the source text of the last non-empty selection (see the paste handler)
  const dropPending = () => { if (pending) setPending(false); };
  const setPending = (on: boolean) => {
    pending = on;
    window.dispatchEvent(new CustomEvent("mathed-prefix", { detail: { on, key: chordLabel(KEYMAPS[mapName].prefix ?? "") } }));
  };

  /** Run a command by name. Returns false for an unknown name. */
  const runCommand = (view: EditorView, cmd: string, wasVertical = false): boolean => {
    switch (cmd) {
      case "left": return horizontal(view, -1, false);
      case "right": return horizontal(view, 1, false);
      case "down": lastVertical = wasVertical; return vertical(view, 1, false);
      case "up": lastVertical = wasVertical; return vertical(view, -1, false);
      case "select-left": return horizontal(view, -1, true);
      case "select-right": return horizontal(view, 1, true);
      case "select-down": lastVertical = wasVertical; return vertical(view, 1, true);
      case "select-up": lastVertical = wasVertical; return vertical(view, -1, true);
      case "word-left": return wordMove(view, -1, false);
      case "word-right": return wordMove(view, 1, false);
      case "select-word-left": return wordMove(view, -1, true);
      case "select-word-right": return wordMove(view, 1, true);
      case "page-down": return pageMove(view, 1, false, wasVertical);
      case "page-up": return pageMove(view, -1, false, wasVertical);
      case "line-start": return homeEnd(view, false, false);
      case "line-end": return homeEnd(view, true, false);
      case "buffer-start": return moveTo(view, 0, false);
      case "buffer-end": {
        const last = view.state.doc.line(view.state.doc.lines);
        moveTo(view, last.from, false);
        return homeEnd(view, true, false);
      }
      case "undo": return undo(view);
      case "redo": return redo(view);
      case "kill-word-backward": return killWordBackward(view);
      case "kill-line": return killLine(view);
      case "comment-line": return toggleComment(view);
      case "raw-line": view.dispatch({ effects: toggleRawLine.of(null) }); return true;
      case "zoom-in": setZoom(view, zoomLevel * 1.1); return true;
      case "zoom-out": setZoom(view, zoomLevel / 1.1); return true;
      case "zoom-reset": setZoom(view, 1); return true;
      case "copy": case "cut": {
        const sel = view.state.selection.main;
        if (sel.empty) return true;
        navigator.clipboard?.writeText(view.state.sliceDoc(sel.from, sel.to)).catch(() => {});
        if (cmd === "cut") view.dispatch({ changes: sel, selection: { anchor: sel.from }, userEvent: "delete.cut", annotations: mathedMove.of(true) });
        return true;
      }
      case "paste":
        navigator.clipboard?.readText().then((t) => {
          if (t) view.dispatch(view.state.replaceSelection(t), { scrollIntoView: true, userEvent: "input.paste", annotations: mathedMove.of(true) });
        }).catch(() => {});
        return true;
      case "search": case "save": case "open": case "goto-line": case "help": case "palette": case "focus-mode":
      case "simplify": case "ai-ask": case "ai-here": case "ai-below": case "ai-replace": case "ai-copy": case "ai-cancel":
      case "settings": case "insert-image":
        ui(cmd); return true;
      case "draw-toggle": case "erase-toggle": case "tutorial": case "keys-home": case "keys-plain": case "keys-vim": ui(cmd); return true;
      case "prefix": setPending(true); return true;
    }
    return false;
  };

  const keyHandler = (e: KeyboardEvent, view: EditorView): boolean => {
    if (e.isComposing) return false;
    const name = keyName(e);
    if (name === null) return false; // a bare modifier: keep a pending prefix
    const mod = e.ctrlKey || e.metaKey;
    const wasVertical = lastVertical;
    lastVertical = false;
    const shift = e.shiftKey;
    const k = e.key;
    const km = KEYMAPS[mapName];
    // by physical key first (the home-row keymap), then by character (plain, vim, and the few character chords of home)
    const names = keyNames(e, pending);
    const find = (table: Record<string, string>) => { for (const n of names) if (table[n]) return table[n]; return undefined; };
    if (aiState.active && !pending && (e.key === "Escape" || name === "C-g" || find(km.keys) === "ai-cancel") && !e.altKey && !e.shiftKey) {
      e.preventDefault(); ui("ai-cancel"); return true;
    }
    if (pending) {
      // Anything after the prefix is consumed. An unbound key does nothing, quietly.
      setPending(false);
      e.preventDefault();
      const c = find(km.leader);
      if (c) runCommand(view, c, wasVertical);
      return true;
    }
    const bound = find(km.keys);
    if (bound) { e.preventDefault(); return runCommand(view, bound, wasVertical); }
    // the home-row keys have no C-y redo (redo is C-S-z): CodeMirror's own Ctrl-Y must not leak in
    if (mapName === "home" && name === "C-y") { e.preventDefault(); return true; }
    // Alt+Left and Alt+Right are history back and forward in browsers: keep them in the editor, as word moves
    if (e.altKey && !e.ctrlKey && !e.metaKey && (k === "ArrowLeft" || k === "ArrowRight")) {
      e.preventDefault(); return wordMove(view, k === "ArrowLeft" ? -1 : 1, shift);
    }
    if (mod && !e.altKey) {
      if (k === "ArrowLeft" || k === "ArrowRight" || k === "ArrowUp" || k === "ArrowDown") return false;
      return false; // copy, paste, undo...: CodeMirror's own keymap
    }
    if (e.altKey && !e.ctrlKey) return false;
    switch (k) {
      case "ArrowLeft": e.preventDefault(); return horizontal(view, -1, shift);
      case "ArrowRight": e.preventDefault(); return horizontal(view, 1, shift);
      case "ArrowUp": lastVertical = wasVertical; e.preventDefault(); return vertical(view, -1, shift);
      case "ArrowDown": lastVertical = wasVertical; e.preventDefault(); return vertical(view, 1, shift);
      case "Home": e.preventDefault(); return homeEnd(view, false, shift);
      case "End": e.preventDefault(); return homeEnd(view, true, shift);
      case "Backspace": e.preventDefault(); return backspace(view, false);
      case "Delete": e.preventDefault(); return backspace(view, true);
      case "Enter": e.preventDefault(); return enter(view);
      case "Tab": e.preventDefault(); return slot(view, shift ? -1 : 1);
    }
    if (k.length === 1 || (k.length === 2 && k.codePointAt(0)! > 0xffff)) {
      e.preventDefault();
      return typeChar(view, k);
    }
    return false;
  };
  const state = EditorState.create({
    doc: initial,
    extensions: [
      // vim's own Ctrl-E (scroll) must not take the prefix: our handler sees the prefix, F11 and Alt-t first, and the key after a prefix
      Prec.highest(EditorView.domEventHandlers({
        keydown: (e: KeyboardEvent, v: EditorView) => {
          if (mapName !== "vim" || e.isComposing) return false;
          const km = KEYMAPS.vim;
          if (!pending && !keyNames(e, false).some((n) => km.keys[n])) return false;
          return keyHandler(e, v);
        },
      })),
      vimComp.of([]),
      EditorView.clipboardInputFilter.of((t) => t.replace(/\uFFFC/g, "")),
      infoField, flagsField, rawField, aiMarksField, decoField, snapFilter,
      inkExtensions,
      histComp.of(history()),
      Prec.high(EditorView.domEventHandlers({
        keydown: keyHandler, mousedown: (e: MouseEvent, v: EditorView) => { dropPending(); return mouseDown(v, e); },
        blur: () => { dropPending(); return false; },
        // picture files, pasted or dropped, become picture lines (main.ts listens for "mathed-images")
        paste: (e: ClipboardEvent, v: EditorView) => {
          if (pictureFiles(e, e.clipboardData)) return true;
          // Linux middle-click pastes the browser's primary selection, which for a selection over pictures is only line
          // breaks and U+FFFC. The text of the last selection here is the source, so paste that.
          const t = e.clipboardData?.getData("text/plain") ?? "";
          if (!t.replace(/[\uFFFC\s]/g, "") && primaryText) {
            e.preventDefault();
            v.dispatch(v.state.replaceSelection(primaryText), { scrollIntoView: true, userEvent: "input.paste" });
            return true;
          }
          return false;
        },
        drop: (e: DragEvent, v: EditorView) => {
          const at = v.posAtCoords({ x: e.clientX, y: e.clientY });
          if (at !== null && imageFiles(e.dataTransfer).length) v.dispatch({ selection: { anchor: v.state.doc.lineAt(at).to }, annotations: mathedMove.of(true) });
          return pictureFiles(e, e.dataTransfer);
        },
        dragover: (e: DragEvent) => { if (imageFiles(e.dataTransfer).length || textFile(e.dataTransfer)) { e.preventDefault(); return true; } return false; },
      })),
      keymap.of(safeKeymap),
      EditorView.updateListener.of((u) => {
        inkLayer?.update(u);
        if (u.selectionSet || u.docChanged) for (const f of caretCbs) f();
        const sm = u.state.selection.main;
        if (!sm.empty && u.selectionSet) primaryText = u.state.sliceDoc(sm.from, sm.to);
        if (u.docChanged || u.state.field(inkField) !== u.startState.field(inkField)) onChange(fullDoc(u.state));
      }),
      phoneComp.of([]),
      // a steady caret on text lines (the native one always blinks); math lines draw their own caret into the picture
      drawSelection({ cursorBlinkRate: 0 }),
      EditorView.editorAttributes.compute(["selection", "doc", rawField], (st) => {
        const line = st.doc.lineAt(st.selection.main.head);
        const raw = st.field(rawField);
        return { class: lineKind(line.text) === "math" && !raw.all && raw.pos !== line.from ? "ml-mathcaret" : "" };
      }),
      EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
      EditorView.theme({}, { dark: true }),
    ],
  });
  const fullDoc = (st: EditorState) => withInk(st.doc.toString(), st.field(inkField), st.doc);
  const view = new EditorView({ state, parent });
  view.dom.addEventListener("pointerdown", dropPending, true);
  view.dom.addEventListener("focusout", dropPending);
  const clickAt = (e: { clientX: number; clientY: number; shiftKey: boolean; target: EventTarget | null }) => {
    lastVertical = false;
    const ev = { button: 0, target: e.target, clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey, preventDefault() {} };
    // the pointer events of a drawing press replaced the mouse events, so place the caret as a click would
    if (!mouseDown(view, ev, false)) {
      const p = posFromPoint(view, document.elementFromPoint(e.clientX, e.clientY), e.clientX, e.clientY);
      if (p !== null) view.dispatch({ selection: EditorSelection.range(e.shiftKey ? view.state.selection.main.anchor : p, p), userEvent: "select.pointer" });
      view.focus();
    }
  };
  const inkLayer: ReturnType<typeof createInkLayer> | undefined = createInkLayer(view, { unit: () => opts.size * PX_PER_PT, click: clickAt });
  if (first.strokes.length) view.dispatch({ effects: replaceInk.of({ strokes: strokesFor(view.state.doc, first.strokes) }), annotations: Transaction.addToHistory.of(false) });

  imageListeners.push(() => view.dispatch({ effects: renderBump.of(null) }));
  onBadLet = () => view.dispatch({ effects: renderBump.of(null) });
  store.onDone = (src) => {
    // a finished compile: redraw the lines waiting for it
    view.dispatch({ effects: renderBump.of(null) });
    view.requestMeasure();
  };

  return {
    view,
    setDoc(full) {
      const x = extractInk(full), text = x.text;
      dropPending();
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 }, annotations: [mathedMove.of(true), Transaction.addToHistory.of(false)] });
      view.dispatch({ effects: replaceInk.of({ strokes: strokesFor(view.state.doc, x.strokes) }), annotations: Transaction.addToHistory.of(false) });
      view.dispatch({ effects: setFlags.of({ from: 0, flags: new Array(view.state.doc.length).fill(0) }), annotations: Transaction.addToHistory.of(false) });
      // a new document starts with an empty history: undo must not walk back into the previous one (removing the history
      // extension drops its state, putting it back makes a fresh one)
      view.dispatch({ effects: histComp.reconfigure([]) });
      view.dispatch({ effects: histComp.reconfigure(history()) });
    },
    scrollToCaret: () => scrollCaretSoon(view),
    getDoc: () => view.state.doc.toString(),
    getDocFull: () => fullDoc(view.state),
    toggleRaw: () => view.dispatch({ effects: toggleRawLine.of(null) }),
    toggleRawAll: () => view.dispatch({ effects: toggleRawAll.of(null) }),
    setKeymap(name) {
      if (pending) setPending(false);
      mapName = name;
      view.dispatch({ effects: vimComp.reconfigure(name === "vim" ? Prec.highest(vim()) : []) });
    },
    runCommand: (name) => runCommand(view, name),
    typeText(text) {
      lastVertical = false;
      for (const ch of text) typeChar(view, ch);
    },
    pressKey(name) {
      const wasVertical = lastVertical;
      lastVertical = false;
      switch (name) {
        case "backspace": return backspace(view, false);
        case "delete": return backspace(view, true);
        case "enter": return enter(view);
        case "tab": return slot(view, 1);
        case "stab": return slot(view, -1);
        case "left": case "right": case "up": case "down": return runCommand(view, name, wasVertical);
        case "home": return homeEnd(view, false, false);
        case "end": return homeEnd(view, true, false);
        case "undo": return undo(view);
        case "redo": return redo(view);
        case "raw": return runCommand(view, "raw-line");
        case "ai": return runCommand(view, "simplify");
        case "image": return runCommand(view, "insert-image");
        case "ink": setInk({ finger: !inkState.finger }); return true;
      }
      return false;
    },
    onCaret: (f) => { caretCbs.push(f); },
    setPhoneInput: (on) => view.dispatch({ effects: phoneComp.reconfigure(on ? EditorView.contentAttributes.of({ inputmode: "none", enterkeyhint: "enter" }) : []) }),
    find: (q, again = true) => findText(view, q, again),
    gotoLine: (n) => gotoLine(view, n),
    setVim: (on) => view.dispatch({ effects: vimComp.reconfigure(on ? Prec.highest(vim()) : []) }),
    rerender: () => view.dispatch({ effects: renderBump.of(null) }),
    zoomBy: (f) => setZoom(view, f === 1 ? 1 : zoomLevel * f),
    zoom: () => zoomLevel,
    aiMarks: () => view.state.field(aiMarksField),
    setAiMarks: (m) => view.dispatch({ effects: setAiMarks.of(m), annotations: mathedMove.of(true) }),
  };
}
