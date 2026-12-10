// Lexing a line: tokens, stops, mark columns. Ported from mathed.el.
import { HOLE, MARK, RAW_CLOSE, RAW_OPEN, isCatAlpha, insidePair, isCatLetterOrDigit, matchAt } from "./chars";
import { nearKind, visibleSpaceP } from "./marked";
import { state } from "./state";

export type Kind = "word" | "raw" | "call" | "string" | "op" | "code" | "comment" | "mark" | "hole" | "char";
/** (BEG END KIND) */
export type Tok = [number, number, Kind];

/** mathed--shorthands, longest first. */
export const SHORTHANDS = [
  "->", "<-", "<->", "=>", "<=", ">=", "!=", "<==>", "==>", "<==", "-->", "<--",
  "|->", ":=", "::=", "=:", "...", ">>", "<<", ">>>", "<<<", "->>", "<<-", ">->",
  "<-<", "~>", "<~", "~~>", "<~~", "[|", "|]", "||", "-<", ">-", "|=>",
  "<=>", "<-->", "+-", "-+",
]
  .map((s, i) => [s, i] as const)
  .sort((a, b) => b[0].length - a[0].length || a[1] - b[1]) // stable, as elisp sort
  .map((x) => x[0]);

/** mathed--word-re */
export const WORD_RE = /\p{L}[\p{L}\p{Nd}]*(?:\.\p{L}+)*/uy;

/** mathed--aliases: LaTeX-habit names typst does not have in math, and the typst name they stand for. */
export const ALIASES: [string, string][] = [
  ["int", "integral"], ["iint", "integral.double"], ["iiint", "integral.triple"],
  ["oint", "integral.cont"], ["prod", "product"], ["infty", "oo"], ["cdot", "dot"],
];

/** mathed--alias-of: the typst name word stands for, or null. An alias never hides a name typst
 * knows or one a #let line defines. */
export function aliasOf(word: string): string | null {
  const a = ALIASES.find((x) => x[0] === word);
  return a && !state.names.has(word) && !state.userNames.includes(word) ? a[1] : null;
}

/** mathed--alias-text: a word or call token text with an alias replaced by the typst name. */
export function aliasText(text: string): string {
  const m = /^(\p{L}+)(\(?)$/u.exec(text);
  if (!m) return text;
  const a = aliasOf(m[1]);
  return a ? a + m[2] : text;
}

/** mathed--valid-name-p */
export function validNameP(word: string): boolean {
  const base = word.split(".")[0];
  return [...base].length === 1 || state.names.has(base) || state.userNames.includes(base) ||
    (base === word && ALIASES.some((x) => x[0] === base));
}

/** mathed--match-close: index after the bracket closing the one at i, or the end of s. */
export function matchClose(s: string, i: number): number {
  let depth = 0, j = i, done = false;
  const n = s.length;
  while (j < n && !done) {
    const c = s[j];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") { depth--; if (depth === 0) done = true; }
    j++;
  }
  return j;
}

/** mathed--tokens */
export function tokens(s: string): Tok[] {
  const out: Tok[] = [];
  const n = s.length;
  let i = 0;
  while (i < n) {
    const c = String.fromCodePoint(s.codePointAt(i)!); // a whole astral character, not half of one
    let j = 0;
    let kind: Kind;
    if (c === MARK) { j = i + 1; kind = "mark"; }
    else if (c === HOLE) { j = i + 1; kind = "hole"; }
    else if (c === RAW_OPEN) {
      const p = s.indexOf(RAW_CLOSE, i);
      j = (p >= 0 ? p : n - 1) + 1;
      kind = "raw";
    } else if (c === '"') {
      j = i + 1;
      while (j < n && s[j] !== '"') { if (s[j] === "\\") j++; j++; }
      j = Math.min(n, j + 1);
      kind = "string";
    } else if (c === "/" && i + 1 < n && s[i + 1] === "/") { j = n; kind = "comment"; }
    else if (c === "\\") {
      j = i + 1 < n && s[i + 1] !== MARK && s[i + 1] !== HOLE ? i + 2 : i + 1;
      kind = "op";
    } else if (c === "#") {
      j = i + 1;
      const m = matchAt(/[\p{L}_][\p{L}\p{Nd}_.-]*/u, s, j);
      if (m) j += m[0].length;
      if (j < n && (s[j] === "(" || s[j] === "[")) j = matchClose(s, j);
      if (j < n && s[j] === ";") j++;
      kind = "code";
    } else if (isCatAlpha(c) && matchAt(WORD_RE, s, i)) {
      const m = matchAt(WORD_RE, s, i)!;
      j = i + m[0].length;
      if (validNameP(s.slice(i, j))) {
        if (j < n && s[j] === "(") { j++; kind = "call"; } else kind = "word";
      } else kind = "raw";
    } else {
      const sh = SHORTHANDS.find((x) => s.startsWith(x, i));
      if (sh) { j = i + sh.length; kind = "op"; }
      else if ((c === "^" || c === "_" || c === "/") && i + 1 < n && s[i + 1] === "(") { j = i + 2; kind = "call"; }
      else { j = i + c.length; kind = "char"; }
    }
    out.push([i, j, kind]);
    i = j;
  }
  return out;
}

const reDigitDot = /^[0-9.]$/;

/** mathed--stops: columns of s where the caret may stand, in order. With thin (mathed--thin-stops), of the
 * stops around a space that typst draws as nothing (x = y, f(a, b)) only one is kept. Only moving the caret
 * wants that: typing, deleting and the snap after an edit need every stop, since the text differs between
 * them even where the picture does not. */
export function stops(s: string, thin = false): number[] {
  const st = rawStops(s);
  return (thin ? dedupeSpaceStops(s, st) : st).filter((c) => !insidePair(s, c));
}

/** mathed--space-drawn-p: the space token ti shows as a gap or a space (see marked). */
function spaceDrawnP(s: string, toks: Tok[], ti: number): boolean {
  if (nearKind(toks, ti, -1, ["string"]) || nearKind(toks, ti, 1, ["string"])) return true;
  const pt = toks[Math.max(0, ti - 1)];
  if (ti > 0 && pt[2] === "op" && s[pt[0]] === "\\") return true;
  return visibleSpaceP(s, toks, ti);
}

/** mathed--ends-term-p: tok, before a space, ends an operand. */
function endsTermP(s: string, tok: Tok): boolean {
  switch (tok[2]) {
    case "raw": case "string": case "code": return true;
    case "word": { const w = s.slice(tok[0], tok[1]); return [...w].length === 1 || GREEK_LETTERS.includes(w); }
    case "char": { const c = s[tok[0]]; return ")]}!'".includes(c) || isCatLetterOrDigit(c); }
    default: return false;
  }
}

/** mathed--dedupe-space-stops: where a run of spaces is drawn as nothing, keep the stop against the
 * term before it if that ends an operand (x| = y), else the one against what follows (, |b). */
function dedupeSpaceStops(s: string, st: number[]): number[] {
  const toks = tokens(s);
  const n = toks.length;
  const blank = (k: number) => toks[k][2] === "char" && (s[toks[k][0]] === " " || s[toks[k][0]] === "\t");
  let ti = 0;
  while (ti < n) {
    if (!blank(ti)) { ti++; continue; }
    let j = ti;
    while (j + 1 < n && blank(j + 1)) j++;
    if (ti > 0 && j + 1 < n) {
      let drawn = false;
      for (let k = ti; k <= j && !drawn; k++) drawn = spaceDrawnP(s, toks, k);
      if (!drawn) {
        const a = toks[ti][0], e = toks[j][1];
        const keep = endsTermP(s, toks[ti - 1]) ? a : e;
        if (st.includes(keep)) st = st.filter((c) => !(c >= a && c <= e && c !== keep));
      }
    }
    ti = j + 1;
  }
  return st;
}

/** The stops of s, spaces not yet thinned. */
function rawStops(s: string): number[] {
  let st: number[] = [0];
  const n = s.length;
  const inner = new Set<number>();
  // [ \t]* skipping from index i
  const skipWs = (i: number) => { while (i < n && (s[i] === " " || s[i] === "\t")) i++; return i; };
  for (const [b, e, kind] of tokens(s)) {
    if (kind === "string") for (let k = b + 1; k < e; k++) { st.push(k); inner.add(k); }
    // In a letter product the caret stops between factors: pii is pi|i.
    if (kind === "raw") {
      const pieces = rawPieces(s.slice(b, e));
      if (pieces) {
        let k = b;
        for (const p of pieces.slice(0, -1)) { k += p.length; st.push(k); inner.add(k); }
      } else for (let k = b + 1; k < e; k++) { st.push(k); inner.add(k); }
    }
    // Right after a bare ^ _ / the caret would become the script itself.
    let skip = kind === "comment";
    if (!skip && kind === "char" && "^_/".includes(s[b])) {
      const m = skipWs(e);
      if (m < n && !(s[m] === ")" || s[m] === "," || s[m] === ";")) skip = true;
    }
    // Inside a string, not between \ and the escaped char.
    if (!skip && kind === "string" && e > b && s[e - 1] === "\\") skip = true;
    if (!skip) st.push(e);
    if (kind === "string") {
      for (let k = b + 1; k < e; k++) if (s[k - 1] === "\\") st = st.filter((x) => x !== k);
    }
  }
  // Nor right before / ' or a bare ^ _ ... (see mathed.el)
  const uniq = [...new Set(st)].sort((a, b) => a - b);
  return uniq.filter((c) => {
    if (!(c > 0 && c < n && !inner.has(c))) return true;
    const m = skipWs(c);
    const ch = m < n ? s[m] : undefined;
    const paren = m + 1 < n && s[m + 1] === "(";
    if (ch === "/" || ch === "'") return false;
    // inside 1000/3 or 10^2: the whole number is the operand
    if (m === c && reDigitDot.test(s[c - 1])) {
      const mm = matchAt(/[0-9.]+/, s, c);
      if (mm && c + mm[0].length < n && "/^_'!".includes(s[c + mm[0].length])) return false;
    }
    // after "/ " or "^ ": the caret would be the operand
    let q = c;
    while (q > 0 && (s[q - 1] === " " || s[q - 1] === "\t")) q--;
    if (q < c && q > 0 && "^_/".includes(s[q - 1]) && !(ch === undefined || ch === ")" || ch === "," || ch === ";")) return false;
    if ((ch === "^" || ch === "_") && !paren) return false;
    if (ch === "!" && m === c && !(s[c - 1] === " " || s[c - 1] === "\t") && !((c + 1 < n ? s[c + 1] : undefined) === "=")) return false;
    return true;
  });
}

/** mathed--mark-cols */
export function markCols(s: string): number[] {
  return stops(s).filter((c) => !(c > 0 && c + 1 < s.length && (s[c] === "^" || s[c] === "_") && s[c + 1] === "("));
}

/** mathed--script-depth: how many ^( or _( slots of s enclose column col. */
export function scriptDepth(s: string, col: number): number {
  const stack: boolean[] = [];
  for (const [b, e, kind] of tokens(s)) {
    if (!(b < col)) break;
    if (kind === "call") { if (e < col + 1) stack.push(s[b] === "^" || s[b] === "_"); }
    else if (kind === "char" && s[b] === "(") stack.push(false);
    else if (kind === "char" && s[b] === ")") stack.pop();
  }
  return stack.filter(Boolean).length;
}

import { GREEK_LETTERS, rawPieces } from "./raw";
