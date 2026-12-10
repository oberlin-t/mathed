// Where things sit in a rendered line: marker lookup, caret and selection
// geometry, vertical movement. Ported from mathed.el; pure data in, numbers out.

/** One `#mk(COL)` marker read back from typst: column, x and baseline y in pt. */
export type Mark = [col: number, x: number, y: number];
/** mathed--meta entry: picture size in pt and its markers, sorted by column. */
export type Meta = { w: number; h: number; marks: Mark[] };

/** Turn the `<mk>` query result into sorted markers (mathed--compile's sentinel). */
export function marksFromQuery(vals: { p: number; i: number; x: number; y: number }[]): Mark[] {
  return vals.filter((m) => m.p === 1).map((m) => [m.i, m.x, m.y] as Mark).sort((a, b) => a[0] - b[0]);
}

/** mathed--mark-at: the marker at col, or the nearest one before it. */
export function markAt(meta: Meta, col: number): Mark | undefined {
  let best = meta.marks[0];
  for (const m of meta.marks) if (m[0] <= col) best = m;
  return best;
}

/** mathed--caret-xy: where to draw the caret for column col of line: [x, y] in pt. */
export function caretXY(meta: Meta, line: string, col: number): [number, number] | undefined {
  const exact = meta.marks.find((m) => m[0] === col);
  if (exact) return [exact[1], exact[2]];
  const prev = markAt(meta, col);
  if (!prev) return undefined;
  if (col + 1 < line.length && (line[col] === "^" || line[col] === "_") && line[col + 1] === "(") {
    // Before ^( there is no marker: use the script's left edge on the base's baseline.
    const m2 = meta.marks.find((m) => m[0] === col + 2);
    return [m2 ? m2[1] : prev[1], prev[2]];
  }
  // Inside a prose word: between the marks on either side of it.
  const next = meta.marks.find((m) => m[0] > col);
  if (next && prev[0] < col && Math.abs(prev[2] - next[2]) < 0.5) {
    return [prev[1] + (next[1] - prev[1]) * ((col - prev[0]) / (next[0] - prev[0])), prev[2]];
  }
  return [prev[1], prev[2]];
}

/** mathed--best-mark */
export function bestMark(marks: Mark[], score: (m: Mark) => number): Mark | undefined {
  return [...marks].sort((a, b) => score(a) - score(b))[0];
}

/** Click at (x, y) pt in the picture: the column of the nearest marker (mathed--posn-pos). */
export function colAtPoint(meta: Meta, x: number, y: number): number | undefined {
  return bestMark(meta.marks, (m) => Math.abs(m[1] - x) + 0.7 * Math.abs(m[2] - 4 - y))?.[0];
}

/** mathed--selection-x: rectangles [x, y, w, h] in pt to shade where a selection covers c0..c1 of a line.
 * wholeStart / wholeEnd: the selection runs past the line's start / end. */
export function selectionRects(meta: Meta, line: string, c0: number, c1: number, wholeStart: boolean, wholeEnd: boolean,
  isProse: boolean, size: number): [number, number, number, number][] {
  if (!isProse) {
    const x0 = wholeStart ? 0 : (caretXY(meta, line, c0) ?? [0, 0])[0];
    const x1 = wholeEnd ? meta.w : (caretXY(meta, line, c1) ?? [0, 0])[0];
    return [[Math.min(x0, x1), 0, Math.abs(x1 - x0), meta.h]];
  }
  const pts: [number, number][] = [];
  const a = caretXY(meta, line, c0); if (a) pts.push(a);
  for (const m of meta.marks) if (m[0] >= c0 && m[0] <= c1) pts.push([m[1], m[2]]);
  const b = caretXY(meta, line, c1); if (b) pts.push(b);
  const rows: { y: number; x0: number; x1: number }[] = [];
  for (const [x, y] of pts) {
    const row = rows.find((r) => Math.abs(r.y - y) < 1);
    if (row) { row.x0 = Math.min(row.x0, x); row.x1 = Math.max(row.x1, x); } else rows.push({ y, x0: x, x1: x });
  }
  return rows.map((r) => [r.x0, r.y - 0.8 * size, Math.max(1, r.x1 - r.x0), 1.1 * size]);
}

/** mathed--other-frac-slot: inside the top of a frac( and moving down (dir 1), or the bottom and
 * moving up, the [beg, end) range of the other part; point is a column. */
export function otherFracSlot(text: string, point: number, dir: number): [number, number] | null {
  // open brackets around point, innermost last
  const stack: number[] = [];
  let inStr = false;
  for (let i = 0; i < point && i < text.length; i++) {
    const c = text[i];
    if (c === "\\") { i++; continue; }
    if (inStr) { if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if ("([{".includes(c)) stack.push(i);
    else if (")]}".includes(c)) stack.pop();
  }
  for (const o of [...stack].reverse()) {
    if (!/(?<![\p{L}\p{N}])(?:frac|binom)$/u.test(text.slice(0, o))) continue;
    // matching close and top-level comma
    let depth = 0, close = -1, comma = -1;
    let str = false;
    for (let k = o; k < text.length; k++) {
      const c = text[k];
      if (c === "\\") { k++; continue; }
      if (str) { if (c === '"') str = false; continue; }
      if (c === '"') str = true;
      else if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) { depth--; if (depth === 0) { close = k; break; } }
      else if (c === "," && depth === 1 && comma < 0) comma = k;
    }
    if (close < 0 || comma < 0) continue;
    if (dir > 0 && point <= comma) return [comma + 1, close];
    if (dir < 0 && point > comma) return [o + 1, comma];
  }
  return null;
}
