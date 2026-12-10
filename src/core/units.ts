// The unit a / or ^ binds. Ported from mathed.el.
import { isAlnum, isBlank, isCatAlpha, isHighSurrogate, isLowSurrogate, trim } from "./chars";
import { WORD_RE } from "./tokens";
import { matchAt } from "./chars";

/** mathed--match-open: index of the bracket opening the one closing at j in s, or null. */
export function matchOpen(s: string, j: number): number | null {
  let depth = 0, k = j;
  while (k >= 0) {
    const c = s[k];
    if (")]}".includes(c)) depth++;
    else if ("([{".includes(c)) { depth--; if (depth === 0) return k; }
    k--;
  }
  return null;
}

/** The character ending at column j, and where it starts (an astral one is two UTF-16 units). */
const cpStart = (s: string, j: number) => (isLowSurrogate(s[j - 1]) && isHighSurrogate(s[j - 2]) ? j - 2 : j - 1);
const cpBefore = (s: string, j: number) => s.slice(cpStart(s, j), j);
const cpAfter = (s: string, k: number) => (isHighSurrogate(s[k]) && isLowSurrogate(s[k + 1]) ? s.slice(k, k + 2) : s[k]);
const isNumCh = (c: string) => (c >= "0" && c <= "9") || c === ".";

/** mathed--unit-start: start of the typst unit that ends at j in s.
 * Returns j when nothing there can be a numerator. */
export function unitStart(s: string, j: number): number {
  if (j <= 0) return j;
  const c = s[j - 1];
  let start: number;
  if (")]}".includes(c)) {
    const o = matchOpen(s, j - 1);
    if (o === null) start = j - 1;
    else if (o > 0 && (s[o - 1] === "^" || s[o - 1] === "_")) start = unitStart(s, o - 1);
    else {
      const m = o > 0 ? /\p{L}[\p{L}\p{Nd}.]*'*$/u.exec(s.slice(0, o)) : null;
      start = m ? m.index : o;
    }
  } else if (c === "'" || c === "!") start = unitStart(s, j - 1);
  else if (c === '"') { const p = s.lastIndexOf('"', j - 2); start = j - 2 >= 0 && p >= 0 ? p : j - 1; }
  else if (c >= "0" && c <= "9") {
    let k = j - 1;
    while (k > 0 && isNumCh(s[k - 1])) k--;
    start = k;
  } else if (isCatAlpha(cpBefore(s, j))) {
    let k = cpStart(s, j);
    while (k > 0 && (isAlnum(cpBefore(s, k)) || s[k - 1] === ".")) k = cpStart(s, k);
    const last = cpStart(s, j);
    while (k < last && !isCatAlpha(cpAfter(s, k))) k += cpAfter(s, k).length;
    start = k;
  } else if (" \t+-*=<>,;&([{|/^_".includes(c)) start = j;
  else start = isLowSurrogate(c) && isHighSurrogate(s[j - 2]) ? j - 2 : j - 1; // an astral character is one unit
  // x^2 binds as one unit: take the base too.
  if (start < j && start > 0 && (s[start - 1] === "^" || s[start - 1] === "_") && !")]}".includes(c)) return unitStart(s, start - 1);
  return start;
}

/** mathed--unit-end: end of the typst unit starting at i in s (after any spaces). */
export function unitEnd(s: string, i: number): number {
  const n = s.length;
  while (i < n && (s[i] === " " || s[i] === "\t")) i++;
  if (i >= n) return i;
  const c = s[i];
  let end: number;
  if ("([{".includes(c)) {
    let depth = 0, k = i, done = false;
    while (k < n && !done) {
      if ("([{".includes(s[k])) depth++;
      else if (")]}".includes(s[k])) { depth--; if (depth === 0) done = true; }
      k++;
    }
    end = k;
  } else if (c === '"') { const k = s.indexOf('"', i + 1); end = k >= 0 ? k + 1 : n; }
  else if (c >= "0" && c <= "9") { let k = i; while (k < n && isNumCh(s[k])) k++; end = k; }
  else if (isCatAlpha(c) && matchAt(WORD_RE, s, i)) {
    const k = i + matchAt(WORD_RE, s, i)![0].length;
    end = k < n && s[k] === "(" ? unitEnd(s, k) : k;
  } else if (c === "+" || c === "-") { const k = unitEnd(s, i + 1); end = k > i + 1 ? k : i; }
  else if ("=<>,;&)]}".includes(c)) end = i;
  else end = isHighSurrogate(c) && isLowSurrogate(s[i + 1]) ? i + 2 : i + 1;
  while (end > i && end < n && "'^_!".includes(s[end])) {
    end = s[end] === "'" || s[end] === "!" ? end + 1 : unitEnd(s, end + 1);
  }
  return end;
}

/** mathed--strip-parens: s without one pair of brackets around all of it. */
export function stripParens(s0: string): string {
  const s = trim(s0);
  if (s.length > 1 && s[0] === "(" && s[s.length - 1] === ")" && matchOpen(s, s.length - 1) === 0) return s.slice(1, -1);
  return s;
}
export { isBlank };
