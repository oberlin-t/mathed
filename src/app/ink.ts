// Freehand drawing. A stroke belongs to the line it starts on; its points are in em (the size of the math text at
// zoom 1: opts.size * PX_PER_PT pixels), measured from the top left of that line's text column, so strokes move with
// their line. Strokes are CodeMirror state (a field mapped through changes) and their changes go through the editor's
// own history as effects, so undo and redo treat a stroke like a typed edit.
import { ChangeSet, EditorState, StateEffect, StateField, Text, Transaction } from "@codemirror/state";
import { EditorView, ViewUpdate } from "@codemirror/view";
import { opts } from "../core";
import { invertedEffects, isolateHistory } from "@codemirror/commands";
import { ls } from "./storage";

// pts: x0 y0 x1 y1 ... in em. A stroke saved by an older version is a point list drawn as a Catmull-Rom spline. With
// bez set, pts is a cubic Bezier chain (start point, then control, control, end for every piece) and is drawn exactly.
export type Stroke = { id: number; anchor: number; pts: number[]; bez?: boolean };

export const STEM = 0.072;       // stroke width in em: the stem thickness of the font
const Q = 32;                    // saved point lists are multiples of 1/Q em
const QB = 64;                   // saved Bezier chains are multiples of 1/QB em (control points need the finer grid)
export const inkState = {
  // a new visitor starts with drawing off (a click or drag selects); someone who used the app before keeps their choice,
  // and if they never made one, the old default (on)
  draw: ((v) => v === "1")(ls.get("mathed-web:doc:draw")),
  erase: false,
  finger: false,                                                // phone mode: a finger draws (only while draw is on)
  listeners: [] as (() => void)[],
};
export function setInk(part: Partial<Pick<typeof inkState, "draw" | "erase" | "finger">>) {
  Object.assign(inkState, part);
  if (part.draw !== undefined) ls.set("mathed-web:doc:draw", part.draw ? "1" : "0");
  for (const f of inkState.listeners) f();
}

let nextId = 1;
export const newInkId = () => nextId++;

// ---- state ----

// `at`: where in the stroke list (the drawing order, so the stacking) the stroke goes back to on undo and redo
export const addInk = StateEffect.define<{ stroke: Stroke; at?: number }>({ map: (v, ch) => ({ ...v, stroke: { ...v.stroke, anchor: ch.mapPos(v.stroke.anchor, 1) } }) });
export const removeInk = StateEffect.define<{ ids: number[] }>();
export const replaceInk = StateEffect.define<{ strokes: Stroke[] }>({ map: (v, ch) => ({ strokes: v.strokes.map((s) => ({ ...s, anchor: ch.mapPos(s.anchor, 1) })) }) });

/** True when a change removed the whole line that contains pos (its text and its line break). */
function lineGone(doc: Text, pos: number, changes: ChangeSet): boolean {
  const line = doc.lineAt(Math.min(pos, doc.length));
  let gone = false;
  const last = line.number === doc.lines;
  if (last && line.number === 1) return false;
  const lo = last ? line.from - 1 : line.from, hi = last ? line.to : line.to + 1;
  changes.iterChangedRanges((fa, ta) => { if (fa <= lo && ta >= hi) gone = true; });
  return gone;
}

export const inkField = StateField.define<Stroke[]>({
  create: () => [],
  update(v, tr) {
    if (tr.docChanged && v.length) v = v.filter((s) => !lineGone(tr.startState.doc, s.anchor, tr.changes)).map((s) => ({ ...s, anchor: Math.min(tr.changes.mapPos(s.anchor, 1), tr.newDoc.length) }));
    for (const e of tr.effects) {
      if (e.is(addInk)) {
        v = v.filter((s) => s.id !== e.value.stroke.id);
        const st = { ...e.value.stroke, anchor: Math.min(e.value.stroke.anchor, tr.newDoc.length) };
        v = e.value.at === undefined ? [...v, st] : [...v.slice(0, e.value.at), st, ...v.slice(e.value.at)];
      }
      else if (e.is(removeInk)) v = v.filter((s) => !e.value.ids.includes(s.id));
      else if (e.is(replaceInk)) v = e.value.strokes;
    }
    return v;
  },
});

export const inkHistory = invertedEffects.of((tr: Transaction) => {
  const before = tr.startState.field(inkField);
  const out: StateEffect<any>[] = [];
  const removed = new Set<number>();
  for (const e of tr.effects) {
    if (e.is(addInk)) out.push(removeInk.of({ ids: [e.value.stroke.id] }));
    else if (e.is(removeInk)) { before.forEach((s, i) => { if (e.value.ids.includes(s.id)) { out.push(addInk.of({ stroke: s, at: i })); removed.add(s.id); } }); }
    else if (e.is(replaceInk)) out.push(replaceInk.of({ strokes: before }));
  }
  if (tr.docChanged) before.forEach((s, i) => { if (!removed.has(s.id) && lineGone(tr.startState.doc, s.anchor, tr.changes)) out.push(addInk.of({ stroke: s, at: i })); });
  return out;
});

export const inkExtensions = [inkField, inkHistory];

// ---- smoothing level (Settings, Appearance) ----

export type Smoothing = "off" | "light" | "smooth" | "strong";
export const SMOOTHINGS: Smoothing[] = ["off", "light", "smooth", "strong"];
const K_SMOOTH = "mathed-web:doc:smoothing";
export function smoothingPref(): Smoothing {
  try { const v = ls.get(K_SMOOTH) as Smoothing | null; if (v && SMOOTHINGS.includes(v)) return v; } catch { /* default */ }
  return "smooth";
}
export function setSmoothingPref(v: Smoothing) { try { ls.set(K_SMOOTH, v); } catch { /* not saved */ } }

/** Off and Light keep a point list. Smooth and Strong run the string stabilizer while drawing and fit Beziers on release:
 *  `string` is the length of the virtual string and `tol` the fitting error, both in em (the stabilizer is given in pixels
 *  of an em of 22.95 px, the text size at zoom 1, so it follows the zoom like the strokes do). */
export const SMOOTH_PARAMS: Record<"smooth" | "strong", { string: number; tol: number }> = {
  smooth: { string: 6 / 22.95, tol: 0.04 },
  strong: { string: 14 / 22.95, tol: 0.1 },
};

// ---- shaping: point lists (Off, Light) ----

/** Thin out a raw stroke (x y pairs, any unit), `passes` times 1-2-1 averaging with the ends fixed, quantize to 1/Q. */
export function shape(raw: number[], minStep: number, passes = 2): number[] {
  let p: [number, number][] = [];
  for (let i = 0; i < raw.length; i += 2) {
    const l = p[p.length - 1];
    if (!l || Math.hypot(raw[i] - l[0], raw[i + 1] - l[1]) >= minStep) p.push([raw[i], raw[i + 1]]);
  }
  const lx = raw[raw.length - 2], ly = raw[raw.length - 1];
  if (p.length && (p[p.length - 1][0] !== lx || p[p.length - 1][1] !== ly)) p.push([lx, ly]);
  for (let pass = 0; pass < passes; pass++) {
    if (p.length < 3) break;
    p = p.map((q, i) => (i === 0 || i === p.length - 1 ? q : [(p[i - 1][0] + 2 * q[0] + p[i + 1][0]) / 4, (p[i - 1][1] + 2 * q[1] + p[i + 1][1]) / 4] as [number, number]));
  }
  const out: number[] = [];
  let px = NaN, py = NaN;
  for (const [x, y] of p) {
    const qx = Math.round(x * Q) / Q, qy = Math.round(y * Q) / Q;
    if (qx === px && qy === py) continue;
    out.push(qx, qy); px = qx; py = qy;
  }
  return out;
}

// ---- shaping: stabilizer, corners, simplification, Bezier fitting (Smooth, Strong) ----

type V = [number, number];
const vsub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
const vadd = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]];
const vmul = (a: V, k: number): V => [a[0] * k, a[1] * k];
const vdot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1];
const vlen = (a: V) => Math.hypot(a[0], a[1]);
const vunit = (a: V): V => { const l = vlen(a); return l > 1e-12 ? [a[0] / l, a[1] / l] : [0, 0]; };
const toV = (pts: number[]): V[] => { const o: V[] = []; for (let i = 0; i + 1 < pts.length; i += 2) o.push([pts[i], pts[i + 1]]); return o; };

/** The polyline with a point at least every `step` along each segment, so what follows does not depend on the event rate. */
function densify(p: V[], step: number): V[] {
  if (!p.length) return [];
  const out: V[] = [p[0]];
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i], n = Math.ceil(vlen(vsub(b, a)) / step);
    for (let k = 1; k <= n; k++) out.push(k === n ? b : [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}

/** One step of the lazy pen: the ink point sits on a string of length R and follows the pointer only when the string is taut. */
export function stringStep(ink: V, pointer: V, R: number): V {
  const d = vlen(vsub(pointer, ink));
  if (d <= R) return ink;
  const k = (d - R) / d;
  return [ink[0] + (pointer[0] - ink[0]) * k, ink[1] + (pointer[1] - ink[1]) * k];
}
const DENSE = 0.04;   // em between the pointer positions fed to the stabilizer

function stabilize(raw: V[], R: number): V[] {
  const out: V[] = [raw[0]];
  let ink = raw[0];
  for (const p of densify(raw, DENSE).slice(1)) { const q = stringStep(ink, p, R); if (q !== ink) { ink = q; out.push(q); } }
  // let go: the ink point glides to where the pointer stopped, so the stroke ends there
  const end = raw[raw.length - 1];
  for (let i = 0; i < 6 && vlen(vsub(end, ink)) > 0.01; i++) { ink = vadd(ink, vmul(vsub(end, ink), 0.5)); out.push(ink); }
  if (out[out.length - 1] !== end) out.push(end);
  return out;
}

const CORNER_DEG = 60, ARM = 0.3, ARC = 0.05;   // turning angle (degrees) over the chord arms of ARM em, on a path resampled every ARC em

/** Indices into `raw` (dense, em) where the path turns by more than 60 degrees within a short window: corners and arrow tips. */
function corners(raw: V[]): number[] {
  // resample evenly along the path, blur a little against jitter
  const idx: number[] = [0];
  const pos: V[] = [raw[0]];
  let acc = 0;
  for (let i = 1; i < raw.length; i++) {
    acc += vlen(vsub(raw[i], raw[i - 1]));
    if (acc >= ARC) { acc = 0; idx.push(i); pos.push(raw[i]); }
  }
  const n = pos.length, k = Math.round(ARM / ARC);
  if (n < 2 * k + 1) return [];
  const sm = pos.map((_, i) => { let x = 0, y = 0, c = 0; for (let j = Math.max(0, i - 1); j <= Math.min(n - 1, i + 1); j++) { x += pos[j][0]; y += pos[j][1]; c++; } return [x / c, y / c] as V; });
  const turn = (i: number, a: number) => {
    const u = vsub(sm[i], sm[i - a]), w = vsub(sm[i + a], sm[i]);
    const lu = vlen(u), lw = vlen(w);
    if (lu < 1e-9 || lw < 1e-9) return 0;
    return Math.acos(Math.max(-1, Math.min(1, vdot(u, w) / (lu * lw)))) * 180 / Math.PI;
  };
  const t: number[] = new Array(n).fill(0), th: number[] = new Array(n).fill(0);
  const h = Math.max(1, k >> 1);
  for (let i = k; i < n - k; i++) { t[i] = turn(i, k); th[i] = turn(i, h); }
  const out: number[] = [];
  for (let i = k; i < n - k; i++) {
    if (t[i] < CORNER_DEG || th[i] < 0.75 * t[i]) continue;
    let best = true;
    for (let j = Math.max(k, i - k); j <= Math.min(n - k - 1, i + k); j++) if (t[j] > t[i] || (t[j] === t[i] && j < i)) { best = false; break; }
    if (best) out.push(idx[i]);
  }
  return out;
}

/** Ramer-Douglas-Peucker: keep the points needed to stay within tol of the path. */
function rdp(p: V[], tol: number): V[] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let dm = 0, im = -1;
    const ab = vsub(p[b], p[a]), l2 = vdot(ab, ab);
    for (let i = a + 1; i < b; i++) {
      const ap = vsub(p[i], p[a]);
      const t = l2 ? Math.max(0, Math.min(1, vdot(ap, ab) / l2)) : 0;
      const d = vlen(vsub(ap, vmul(ab, t)));
      if (d > dm) { dm = d; im = i; }
    }
    if (dm > tol && im > 0) { keep[im] = 1; stack.push([a, im], [im, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

// Schneider, "An Algorithm for Automatically Fitting Digitized Curves" (Graphics Gems, 1990).
const bez = (b: V[], t: number): V => { const s = 1 - t; return [s * s * s * b[0][0] + 3 * s * s * t * b[1][0] + 3 * s * t * t * b[2][0] + t * t * t * b[3][0], s * s * s * b[0][1] + 3 * s * s * t * b[1][1] + 3 * s * t * t * b[2][1] + t * t * t * b[3][1]]; };
const bez1 = (b: V[], t: number): V => { const s = 1 - t, q: V[] = [vsub(b[1], b[0]), vsub(b[2], b[1]), vsub(b[3], b[2])]; return [3 * (s * s * q[0][0] + 2 * s * t * q[1][0] + t * t * q[2][0]), 3 * (s * s * q[0][1] + 2 * s * t * q[1][1] + t * t * q[2][1])]; };
const bez2 = (b: V[], t: number): V => { const s = 1 - t, q: V[] = [vsub(b[1], b[0]), vsub(b[2], b[1]), vsub(b[3], b[2])]; return [6 * (s * (q[1][0] - q[0][0]) + t * (q[2][0] - q[1][0])), 6 * (s * (q[1][1] - q[0][1]) + t * (q[2][1] - q[1][1]))]; };

function chordParams(d: V[]): number[] {
  const u = [0];
  for (let i = 1; i < d.length; i++) u.push(u[i - 1] + vlen(vsub(d[i], d[i - 1])));
  const L = u[u.length - 1] || 1;
  return u.map((v) => v / L);
}

function generateBezier(d: V[], u: number[], t1: V, t2: V): V[] {
  const n = d.length, first = d[0], last = d[n - 1];
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
  for (let i = 0; i < n; i++) {
    const t = u[i], s = 1 - t, b0 = s * s * s, b1 = 3 * t * s * s, b2 = 3 * t * t * s, b3 = t * t * t;
    const a1 = vmul(t1, b1), a2 = vmul(t2, b2);
    c00 += vdot(a1, a1); c01 += vdot(a1, a2); c11 += vdot(a2, a2);
    const tmp = vsub(d[i], vadd(vmul(first, b0 + b1), vmul(last, b2 + b3)));
    x0 += vdot(a1, tmp); x1 += vdot(a2, tmp);
  }
  const det = c00 * c11 - c01 * c01;
  const seg = vlen(vsub(last, first));
  let al = 0, ar = 0;
  if (Math.abs(det) > 1e-12) { al = (x0 * c11 - x1 * c01) / det; ar = (c00 * x1 - c01 * x0) / det; }
  if (!(al > 1e-6 * seg) || !(ar > 1e-6 * seg) || al > seg * 1.5 || ar > seg * 1.5) { al = ar = seg / 3; }   // the Wu/Barsky heuristic
  return [first, vadd(first, vmul(t1, al)), vadd(last, vmul(t2, ar)), last];
}

function reparam(d: V[], u: number[], b: V[]): number[] {
  return u.map((t, i) => {
    const q = bez(b, t), q1 = bez1(b, t), q2 = bez2(b, t), e = vsub(q, d[i]);
    const num = vdot(e, q1), den = vdot(q1, q1) + vdot(e, q2);
    return den === 0 ? t : Math.max(0, Math.min(1, t - num / den));
  });
}

function maxError(d: V[], b: V[], u: number[]): { err: number; at: number } {
  let err = 0, at = d.length >> 1;
  for (let i = 1; i < d.length - 1; i++) { const e = vsub(bez(b, u[i]), d[i]), s = vdot(e, e); if (s >= err) { err = s; at = i; } }
  return { err, at };
}

function fitCubic(d: V[], t1: V, t2: V, tol: number, out: V[][]) {
  if (d.length === 2) {
    const k = vlen(vsub(d[1], d[0])) / 3;
    out.push([d[0], vadd(d[0], vmul(t1, k)), vadd(d[1], vmul(t2, k)), d[1]]);
    return;
  }
  let u = chordParams(d);
  let b = generateBezier(d, u, t1, t2);
  let { err, at } = maxError(d, b, u);
  if (err < tol * tol) { out.push(b); return; }
  if (err < 4 * tol * tol) {
    for (let i = 0; i < 6; i++) {
      u = reparam(d, u, b); b = generateBezier(d, u, t1, t2);
      ({ err, at } = maxError(d, b, u));
      if (err < tol * tol) { out.push(b); return; }
    }
  }
  const tc = vunit(vsub(d[at - 1], d[at + 1]));
  fitCubic(d.slice(0, at + 1), t1, tc, tol, out);
  fitCubic(d.slice(at), vmul(tc, -1), t2, tol, out);
}

/** Fit a chain of cubic Beziers (start, then c1 c2 end per piece) to the points, each within tol of them. */
export function fitCurve(p: V[], tol: number): V[] {
  if (p.length === 0) return [];
  if (p.length === 1) return [p[0]];
  // a unit tangent at each end from a few points in, not from the noisy first step
  const tan = (a: number, dir: number): V => { let j = a + dir; while (j > 0 && j < p.length - 1 && vlen(vsub(p[j], p[a])) < 0.1) j += dir; return vunit(vsub(p[Math.max(0, Math.min(p.length - 1, j))], p[a])); };
  const pieces: V[][] = [];
  fitCubic(p, tan(0, 1), tan(p.length - 1, -1), tol, pieces);
  const chain: V[] = [pieces[0][0]];
  for (const b of pieces) chain.push(b[1], b[2], b[3]);
  return chain;
}

/** Evaluate a Bezier chain (flat x y list, 1 + 3k points) at the end of each of `per` steps per piece, including the start. */
export function flattenBezier(pts: number[], per = 8): number[] {
  const out: number[] = pts.length >= 2 ? [pts[0], pts[1]] : [];
  for (let i = 0; i + 7 < pts.length; i += 6) {
    const b: V[] = [[pts[i], pts[i + 1]], [pts[i + 2], pts[i + 3]], [pts[i + 4], pts[i + 5]], [pts[i + 6], pts[i + 7]]];
    for (let k = 1; k <= per; k++) { const q = bez(b, k / per); out.push(q[0], q[1]); }
  }
  return out;
}

/** The stroke to keep for a raw pointer path (x y pairs in em): a point list (Off, Light) or a fitted Bezier chain (Smooth, Strong). */
export function buildStroke(raw: number[], level: Smoothing): { pts: number[]; bez: boolean } {
  if (level === "off") return { pts: shape(raw, 0.03, 0), bez: false };
  if (level === "light") return { pts: shape(raw, 0.03), bez: false };
  const { string: R, tol } = SMOOTH_PARAMS[level];
  const dense = densify(toV(raw), DENSE);
  if (dense.length < 2) return { pts: [], bez: true };
  // corners are found in the pointer path: the string would round them off. Each piece gets its own string, starting at the corner.
  const cuts = [0, ...corners(dense), dense.length - 1];
  let chain: V[] = [];
  for (let c = 0; c + 1 < cuts.length; c++) {
    const seg = dense.slice(cuts[c], cuts[c + 1] + 1);
    if (seg.length < 2) continue;
    const piece = fitCurve(rdp(stabilize(seg, R), tol * 0.25), tol);
    chain = chain.length ? chain.concat(piece.slice(1)) : piece;
  }
  const out: number[] = [];
  for (const [x, y] of chain) out.push(Math.round(x * QB) / QB, Math.round(y * QB) / QB);
  return { pts: out, bez: true };
}

/** An SVG path (pixels) through a Bezier chain. */
export function pathBez(pts: number[], unit: number): string {
  const f = (v: number) => (Math.round(v * unit * 100) / 100).toString();
  if (pts.length < 2) return "";
  let d = `M${f(pts[0])} ${f(pts[1])}`;
  if (pts.length < 8) return d + `l0 0`;
  for (let i = 2; i + 5 < pts.length; i += 6) d += `C${f(pts[i])} ${f(pts[i + 1])} ${f(pts[i + 2])} ${f(pts[i + 3])} ${f(pts[i + 4])} ${f(pts[i + 5])}`;
  return d;
}

/** The path of a stroke, either kind. */
export const strokeD = (s: { pts: number[]; bez?: boolean }, unit: number) => (s.bez ? pathBez(s.pts, unit) : pathD(s.pts, unit));
const flatCache = new WeakMap<number[], number[]>();
/** A polyline close to the stroke, for hit tests. */
export function flatPts(s: { pts: number[]; bez?: boolean }): number[] {
  if (!s.bez) return s.pts;
  let f = flatCache.get(s.pts);
  if (!f) flatCache.set(s.pts, (f = flattenBezier(s.pts)));
  return f;
}

/** An SVG path (pixels) through the points: Catmull-Rom turned into cubic Beziers. */
export function pathD(pts: number[], unit: number): string {
  const n = pts.length / 2;
  if (n === 0) return "";
  const P = (i: number) => [pts[2 * Math.max(0, Math.min(n - 1, i))] * unit, pts[2 * Math.max(0, Math.min(n - 1, i)) + 1] * unit];
  const f = (v: number) => (Math.round(v * 100) / 100).toString();
  let d = `M${f(P(0)[0])} ${f(P(0)[1])}`;
  if (n === 1) return d + `l0 0`;
  for (let i = 0; i < n - 1; i++) {
    const [p0, p1, p2, p3] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

/** Distance from point (x, y) to the polyline pts (all in the same unit). */
export function distToStroke(pts: number[], x: number, y: number): number {
  let best = Infinity;
  const n = pts.length / 2;
  for (let i = 0; i < n; i++) {
    const ax = pts[2 * i], ay = pts[2 * i + 1];
    const bx = i + 1 < n ? pts[2 * i + 2] : ax, by = i + 1 < n ? pts[2 * i + 3] : ay;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}

// ---- saving: `// ink:LINE DATA` lines ----

const b64 = (b: number[]) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s: string) => [...atob(s.replace(/-/g, "+").replace(/_/g, "/"))].map((c) => c.charCodeAt(0));
const zig = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n);
const unzig = (n: number) => (n & 1 ? -(n + 1) / 2 : n / 2);

/** The first point absolute, then the steps, as zigzag varints in base64url: in 1/32 em for a point list, in 1/64 em for a Bezier chain. */
export function encodeStroke(pts: number[], isBez = false): string {
  const Q = isBez ? QB : 32;
  const bytes: number[] = [];
  let px = 0, py = 0;
  for (let i = 0; i < pts.length; i += 2) {
    const x = Math.round(pts[i] * Q), y = Math.round(pts[i + 1] * Q);
    for (let v of [zig(x - px), zig(y - py)]) { while (v >= 128) { bytes.push((v & 127) | 128); v = Math.floor(v / 128); } bytes.push(v); }
    px = x; py = y;
  }
  return b64(bytes);
}
export function decodeStroke(data: string, isBez = false): number[] {
  const Q = isBez ? QB : 32;
  const b = unb64(data), vals: number[] = [];
  for (let i = 0; i < b.length;) { let v = 0, m = 1, c; do { c = b[i++]; v += (c & 127) * m; m *= 128; } while (c & 128 && i < b.length); vals.push(unzig(v)); }
  const pts: number[] = [];
  let x = 0, y = 0;
  for (let i = 0; i + 1 < vals.length; i += 2) { x += vals[i]; y += vals[i + 1]; pts.push(x / Q, y / Q); }
  return pts;
}

// `// ink:LINE DATA` is a point list (every version up to the first with smoothing). `// ink:LINE b DATA` is a Bezier chain.
const INK_LINE = /^\/\/ ink:(\d+) (?:(b) )?([A-Za-z0-9_-]+)\s*$/;

/** TEXT followed by one `// ink:LINE DATA` comment line per stroke (a plain .math reader sees comments). */
export function withInk(text: string, strokes: Stroke[], doc: Text): string {
  if (!strokes.length) return text;
  const lines = strokes.filter((s) => s.pts.length >= 2).map((s) => `// ink:${doc.lineAt(Math.min(s.anchor, doc.length)).number} ${s.bez ? "b " : ""}${encodeStroke(s.pts, !!s.bez)}`);
  return lines.length ? text + "\n" + lines.join("\n") + "\n" : text;
}

/** Take the trailing run of `// ink:` lines out of TEXT. */
export function extractInk(text: string): { text: string; strokes: { line: number; pts: number[]; bez?: boolean }[] } {
  if (!text.includes("// ink:")) return { text, strokes: [] };
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const found: { line: number; pts: number[]; bez?: boolean }[] = [];
  let end = lines.length;
  while (end > 0 && INK_LINE.test(lines[end - 1])) {
    const m = INK_LINE.exec(lines[end - 1])!;
    const isBez = m[2] === "b", pts = decodeStroke(m[3], isBez);
    found.unshift({ line: +m[1], pts, ...(isBez && pts.length >= 8 && (pts.length / 2 - 1) % 3 === 0 ? { bez: true } : {}) });
    end--;
  }
  if (!found.length) return { text, strokes: [] };
  return { text: lines.slice(0, end).join("\n"), strokes: found };
}

/** Strokes of a loaded document, as an effect-ready list. */
export function strokesFor(doc: Text, found: { line: number; pts: number[]; bez?: boolean }[]): Stroke[] {
  return found.filter((f) => f.line >= 1 && f.line <= doc.lines && f.pts.length >= 2).map((f) => ({ id: newInkId(), anchor: doc.line(f.line).from, pts: f.pts, ...(f.bez ? { bez: true } : {}) }));
}

// ---- the drawing layer ----

export type InkHooks = {
  unit(): number;                                   // pixels in one em
  click(e: { clientX: number; clientY: number; shiftKey: boolean; target: EventTarget | null }): void;  // a press that did not move
};

const NS = "http://www.w3.org/2000/svg";

export function createInkLayer(view: EditorView, hooks: InkHooks) {
  const scroller = view.scrollDOM;
  const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
  svg.setAttribute("class", "ink-layer");
  scroller.appendChild(svg);
  const gEl = document.createElementNS(NS, "g");
  svg.appendChild(gEl);
  const live = document.createElementNS(NS, "path");
  live.setAttribute("class", "ink-live");
  svg.appendChild(live);
  const string = document.createElementNS(NS, "path");   // the string of the stabilizer: ink point to pointer
  string.setAttribute("class", "ink-string");
  svg.appendChild(string);

  let pendingErase = new Set<number>();
  let raf = 0;

  /** Pixel origin (scroller content coordinates) of the text column at the top of a line. */
  const origin = () => {
    const sr = scroller.getBoundingClientRect();
    const ln = view.contentDOM.querySelector(".cm-line") as HTMLElement | null;
    const lr = (ln ?? view.contentDOM).getBoundingClientRect();
    const pad = ln ? parseFloat(getComputedStyle(ln).paddingLeft) || 0 : parseFloat(getComputedStyle(view.contentDOM).paddingLeft) || 0;
    return { left: lr.left + pad - sr.left + scroller.scrollLeft, top: view.documentTop - sr.top + scroller.scrollTop, sr };
  };
  const lineTop = (pos: number) => view.lineBlockAt(Math.min(pos, view.state.doc.length)).top;

  const draw = () => {
    raf = 0;
    const u = hooks.unit();
    const o = origin();
    // sized from the content, not from the scroller: the scroller's own scroll size includes this svg, so it could only grow
    const cw = Math.max(view.contentDOM.offsetLeft + view.contentDOM.offsetWidth, scroller.clientWidth);
    const ch = Math.max(view.contentDOM.offsetTop + view.contentDOM.offsetHeight, scroller.clientHeight);
    svg.style.width = cw + "px";
    svg.style.height = ch + "px";
    svg.style.color = opts.fg;    // the ink of the typeset text, so strokes follow the theme
    gEl.setAttribute("stroke-width", String(STEM * u));
    const strokes = view.state.field(inkField);
    const have = new Map<string, Element>();
    for (const el of Array.from(gEl.children)) have.set((el as HTMLElement).dataset.id!, el);
    for (const s of strokes) {
      let el = have.get(String(s.id)) as SVGPathElement | undefined;
      if (!el) { el = document.createElementNS(NS, "path"); el.dataset.id = String(s.id); gEl.appendChild(el); }
      have.delete(String(s.id));
      el.setAttribute("transform", `translate(${o.left} ${o.top + lineTop(s.anchor)})`);
      const d = strokeD(s, u);
      if (el.getAttribute("d") !== d) el.setAttribute("d", d);
      el.classList.toggle("ink-del", pendingErase.has(s.id));
    }
    for (const el of have.values()) el.remove();
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(draw); };
  const update = (u: ViewUpdate) => { void u; schedule(); };
  new ResizeObserver(schedule).observe(view.contentDOM);
  inkState.listeners.push(() => { scroller.classList.toggle("ink-finger", inkState.draw && inkState.finger); scroller.classList.toggle("ink-on", inkState.draw); scroller.classList.toggle("ink-erase", inkState.erase); });

  // ---- pointer input ----
  type Cur = { id: number; kind: string; erase: boolean; x0: number; y0: number; moved: number; anchor: number; line0: number; raw: number[]; level: Smoothing; ink: V | null; inkPts: number[]; startTarget: EventTarget | null; shift: boolean };
  let cur: Cur | null = null;
  /** Add a pointer position; with a string stabilizer on, move the ink point along behind it. */
  const feed = (c: Cur, p: number[]) => {
    const last = c.raw.length >= 2 ? ([c.raw[c.raw.length - 2], c.raw[c.raw.length - 1]] as V) : null;
    c.raw.push(p[0], p[1]);
    if (c.level !== "smooth" && c.level !== "strong") return;
    const R = SMOOTH_PARAMS[c.level].string;
    if (!c.ink) { c.ink = [p[0], p[1]]; c.inkPts.push(p[0], p[1]); return; }
    const a = last!, n = Math.max(1, Math.ceil(Math.hypot(p[0] - a[0], p[1] - a[1]) / DENSE));
    for (let k = 1; k <= n; k++) {
      const q = stringStep(c.ink, [a[0] + (p[0] - a[0]) * k / n, a[1] + (p[1] - a[1]) * k / n], R);
      if (q !== c.ink) { c.ink = q; c.inkPts.push(q[0], q[1]); }
    }
  };

  const toEm = (cx: number, cy: number, anchor: number) => {
    const o = origin(), u = hooks.unit();
    return [(cx - o.sr.left + scroller.scrollLeft - o.left) / u, (cy - o.sr.top + scroller.scrollTop - o.top - lineTop(anchor)) / u];
  };
  const lineAtY = (cy: number) => {
    const blk = view.lineBlockAtHeight(cy - view.documentTop);
    return blk.from;
  };
  const eraseAt = (cx: number, cy: number) => {
    const u = hooks.unit(), o = origin();
    const px = cx - o.sr.left + scroller.scrollLeft - o.left, py = cy - o.sr.top + scroller.scrollTop - o.top;
    let hit = false;
    for (const s of view.state.field(inkField)) {
      if (pendingErase.has(s.id)) continue;
      const lt = lineTop(s.anchor);
      const d = distToStroke(flatPts(s).map((v, i) => v * u + (i % 2 ? lt : 0)), px, py);
      if (d <= Math.max(5, 0.25 * u) + STEM * u / 2) { pendingErase.add(s.id); hit = true; }
    }
    if (hit) schedule();
    return hit;
  };

  const allowed = (e: PointerEvent) => {
    if (e.pointerType === "pen") return true;
    if (e.pointerType === "touch") return inkState.draw && inkState.finger;
    return inkState.draw && e.button === 0;
  };
  scroller.addEventListener("pointerdown", (e: PointerEvent) => {
    if (cur || !allowed(e)) return;
    e.preventDefault();
    try { scroller.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    const erase = inkState.erase || e.shiftKey || (e.pointerType === "pen" && (e.buttons & 32) !== 0);
    const anchor = lineAtY(e.clientY);
    cur = { id: e.pointerId, kind: e.pointerType, erase, x0: e.clientX, y0: e.clientY, moved: 0, anchor, line0: anchor, raw: [], level: smoothingPref(), ink: null, inkPts: [], startTarget: e.target, shift: e.shiftKey };
    // any press in the editor focuses it and puts the caret there, whether or not drawing is on
    // (focus now; the caret goes to the press position when the stroke ends, so the line does not change under the pen)
    if (e.pointerType !== "touch") view.contentDOM.focus({ preventScroll: true });
    if (erase) eraseAt(e.clientX, e.clientY);
    else feed(cur, toEm(e.clientX, e.clientY, anchor));
  }, true);
  scroller.addEventListener("pointermove", (e: PointerEvent) => {
    if (!cur || e.pointerId !== cur.id) return;
    const evs = e.getCoalescedEvents?.() ?? [e];
    for (const ev of evs.length ? evs : [e]) {
      cur.moved = Math.max(cur.moved, Math.hypot(ev.clientX - cur.x0, ev.clientY - cur.y0));
      if (cur.erase) eraseAt(ev.clientX, ev.clientY);
      else feed(cur, toEm(ev.clientX, ev.clientY, cur.anchor));
    }
    if (!cur.erase && cur.moved >= 4) {
      live.setAttribute("stroke-width", String(STEM * hooks.unit()));
      const o = origin();
      live.setAttribute("transform", `translate(${o.left} ${o.top + lineTop(cur.anchor)})`);
      const u = hooks.unit();
      if (cur.ink) {
        live.setAttribute("d", "M" + cur.inkPts.map((v, i) => (Math.round(v * u * 100) / 100) + (i % 2 ? "L" : " ")).join("").replace(/L$/, ""));
        const r = cur.raw, n = r.length;
        string.setAttribute("transform", `translate(${o.left} ${o.top + lineTop(cur.anchor)})`);
        string.setAttribute("d", `M${cur.ink[0] * u} ${cur.ink[1] * u}L${r[n - 2] * u} ${r[n - 1] * u}`);
      } else live.setAttribute("d", pathD(shape(cur.raw, 0.03, cur.level === "off" ? 0 : 2), u));
    }
    e.preventDefault();
  });
  const finish = (e: PointerEvent, cancel: boolean) => {
    if (!cur || e.pointerId !== cur.id) return;
    const c = cur; cur = null;
    live.setAttribute("d", ""); string.setAttribute("d", "");
    try { scroller.releasePointerCapture(e.pointerId); } catch { /* released */ }
    if (cancel) { pendingErase.clear(); schedule(); return; }
    const place = () => { if (c.kind !== "touch") hooks.click({ clientX: c.x0, clientY: c.y0, shiftKey: false, target: c.startTarget }); };
    if (c.erase) {
      const ids = [...pendingErase]; pendingErase = new Set();
      if (ids.length) { view.dispatch({ effects: removeInk.of({ ids }), annotations: [isolateHistory.of("full")] }); place(); }
      else if (c.moved < 4) hooks.click({ clientX: e.clientX, clientY: e.clientY, shiftKey: c.shift, target: c.startTarget });
      schedule();
      return;
    }
    if (c.moved < 4) { hooks.click({ clientX: e.clientX, clientY: e.clientY, shiftKey: c.shift, target: c.startTarget }); return; }
    const built = buildStroke(c.raw, c.level);
    if (built.pts.length < 4) { place(); return; }
    const stroke: Stroke = { id: newInkId(), anchor: c.anchor, pts: built.pts, ...(built.bez ? { bez: true } : {}) };
    view.dispatch({ effects: addInk.of({ stroke }), annotations: [isolateHistory.of("full")] });
    place();
  };
  scroller.addEventListener("pointerup", (e) => finish(e, false));
  scroller.addEventListener("pointercancel", (e) => finish(e, true));
  // a pen on a touch screen would otherwise also pan the page
  scroller.addEventListener("touchmove", (e) => { if (cur && cur.kind !== "mouse") e.preventDefault(); }, { passive: false });
  inkState.listeners.forEach((f) => f());

  return { update, redraw: schedule, svg };
}
export { EditorState };
