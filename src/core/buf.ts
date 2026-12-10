// A one-line buffer with point and text properties, standing in for the Emacs
// buffer the editing commands of mathed.el work on. Positions are columns.
import { insidePair, isWordCh } from "./chars";

/** Text properties of mathed.el, as bit flags on a character. */
export const P_SLASH = 1;      // mathed-slash: this ( opens a frac( that / made
export const P_GROUP = 2;      // mathed-group: this ( of ^( _( was opened by the user
export const P_DEN_GROUP = 4;  // mathed-den-group
export const P_LIMIT = 8;      // mathed-limit: this ( opens a big-operator limit slot

export class SexpError extends Error {}

export class Buf {
  text: string;
  flags: number[];
  point: number;
  /** buffer-chars-modified-tick */
  tick = 0;

  constructor(text = "", point?: number, flags?: number[]) {
    this.text = text;
    this.flags = flags ? flags.slice() : new Array(text.length).fill(0);
    this.point = point ?? text.length;
  }

  get length() { return this.text.length; }
  /** The character (a whole surrogate pair for an astral one) after p. */
  charAfter(p = this.point): string | undefined {
    if (!(p >= 0 && p < this.text.length)) return undefined;
    return insidePair(this.text, p + 1) ? this.text.slice(p, p + 2) : this.text[p];
  }
  /** The character before p. */
  charBefore(p = this.point): string | undefined {
    if (!(p > 0 && p <= this.text.length)) return undefined;
    return insidePair(this.text, p - 1) ? this.text.slice(p - 2, p) : this.text[p - 1];
  }
  /** Column n characters (not UTF-16 units) after (n<0: before) column p. */
  private cpMove(p: number, n: number): number {
    while (n > 0 && p < this.text.length) { p += insidePair(this.text, p + 1) ? 2 : 1; n--; }
    while (n < 0 && p > 0) { p -= insidePair(this.text, p - 1) ? 2 : 1; n++; }
    return p;
  }
  getFlag(i: number, f: number) { return i >= 0 && i < this.flags.length && (this.flags[i] & f) !== 0; }
  putFlag(i: number, f: number) { if (i >= 0 && i < this.flags.length) this.flags[i] |= f; }
  removeFlag(i: number, f: number) { if (i >= 0 && i < this.flags.length) this.flags[i] &= ~f; }
  /** looking-at: does text at point start with s. */
  lookingAt(s: string) { return this.text.startsWith(s, this.point); }
  before(n = this.point) { return this.text.slice(0, n); }

  /** insert / insert-and-inherit at point. self-insert-command inherits the
   * properties of the character before (they are rear-sticky). */
  insert(s: string, inherit = false) {
    const f = inherit && this.point > 0 ? this.flags[this.point - 1] : 0;
    this.insertAt(this.point, s, f);
    this.point += s.length;
  }

  /** Insert at pos; a point after pos moves along, a point at pos stays (a saved excursion). */
  insertAt(pos: number, s: string, f = 0) {
    this.text = this.text.slice(0, pos) + s + this.text.slice(pos);
    this.flags.splice(pos, 0, ...new Array(s.length).fill(f));
    if (pos < this.point) this.point += s.length;
    this.tick++;
  }

  /** delete-region */
  deleteRegion(b: number, e: number) {
    if (e <= b) return;
    this.text = this.text.slice(0, b) + this.text.slice(e);
    this.flags.splice(b, e - b);
    if (this.point >= e) this.point -= e - b;
    else if (this.point > b) this.point = b;
    this.tick++;
  }

  /** delete-char N at point (N>0 after, N<0 before) */
  deleteChar(n: number) {
    if (n > 0) this.deleteRegion(this.point, this.cpMove(this.point, n));
    else this.deleteRegion(this.cpMove(this.point, n), this.point);
  }
  forwardChar(n = 1) { this.point = this.cpMove(this.point, n); }
  backwardChar(n = 1) { this.point = this.cpMove(this.point, -n); }

  skipBackward(chars: string, limit = 0) { while (this.point > limit && chars.includes(this.text[this.point - 1])) this.point--; }
  skipForward(chars: string) { while (this.point < this.length && chars.includes(this.text[this.point])) this.point++; }

  /** (nth 1 (syntax-ppss)): the position of the innermost open bracket around pos, or null. */
  ppssOpen(pos = this.point): number | null {
    return enclosingOpen(this.text, pos);
  }
}

/** Syntax of mathed--syntax-table: strings with ", \ escapes, brackets ( [ { ). */
export function enclosingOpen(text: string, pos: number): number | null {
  const stack: number[] = [];
  let inStr = false;
  for (let i = 0; i < pos && i < text.length; i++) {
    const c = text[i];
    if (c === "\\") { i++; continue; }
    if (inStr) { if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if ("([{".includes(c)) stack.push(i);
    else if (")]}".includes(c)) stack.pop();
  }
  return stack.length ? stack[stack.length - 1] : null;
}

/** forward-sexp from an opening bracket or quote at i: the index after it. Throws like scan-error. */
export function forwardSexp(text: string, i: number): number {
  const c = text[i];
  if (c === '"') {
    for (let k = i + 1; k < text.length; k++) {
      if (text[k] === "\\") { k++; continue; }
      if (text[k] === '"') return k + 1;
    }
    throw new SexpError("Unbalanced parentheses");
  }
  if (!"([{".includes(c ?? "")) throw new SexpError("not at a sexp");
  const stack: number[] = [];
  let inStr = false;
  for (let k = i; k < text.length; k++) {
    const ch = text[k];
    if (ch === "\\") { k++; continue; }
    if (inStr) { if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if ("([{".includes(ch)) stack.push(k);
    else if (")]}".includes(ch)) { stack.pop(); if (stack.length === 0) return k + 1; }
  }
  throw new SexpError("Unbalanced parentheses");
}

/** backward-sexp from just after a closing bracket at after-1: the index of its opener. */
export function backwardSexp(text: string, after: number): number {
  const close = after - 1;
  if (!")]}".includes(text[close] ?? "")) throw new SexpError("not after a closer");
  const stack: number[] = [];
  let inStr = false;
  for (let k = 0; k <= close; k++) {
    const ch = text[k];
    if (ch === "\\") { k++; continue; }
    if (inStr) { if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if ("([{".includes(ch)) stack.push(k);
    else if (")]}".includes(ch)) {
      const o = stack.pop();
      if (k === close) { if (o === undefined) throw new SexpError("Unbalanced parentheses"); return o; }
    }
  }
  throw new SexpError("Unbalanced parentheses");
}

/** The trailing symbol (run of word constituents) of s, as `\_<NAME` in looking-back sees it. */
export function trailingSymbol(s: string): { start: number; name: string } {
  let k = s.length;
  while (k > 0 && isWordCh(s[k - 1])) k--;
  return { start: k, name: s.slice(k) };
}
