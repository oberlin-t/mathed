// Typing: mathed-insert, deletion, slot leaving, a/b -> frac(a, b), and the
// post-command snap. Ported from mathed.el; each function names its original.
import {
  Buf, P_DEN_GROUP, P_GROUP, P_LIMIT, P_SLASH, SexpError, backwardSexp, forwardSexp, trailingSymbol,
} from "./buf";
import { PAIRS, isAlpha, isBlank, isCatAlpha, isCatLetterOrDigit, isSpaceTab, matchAt, trim, trimLeft } from "./chars";
import { ghosts } from "./marked";
import { caretStops, lineKind, prose, Run } from "./prose";
import { rawPieces } from "./raw";
import { state } from "./state";
import { WORD_RE, tokens, validNameP } from "./tokens";
import { stripParens, unitEnd, unitStart } from "./units";

/** mathed--two-slot */
export const TWO_SLOT = ["frac", "binom", "root", "dfrac", "tfrac"];
/** mathed--big-ops */
export const BIG_OPS = [
  "sum", "product", "prod", "coprod", "integral", "integral.double", "integral.triple",
  "integral.cont", "int", "iint", "iiint", "oint", "lim", "limsup", "liminf", "union", "union.big", "sect", "sect.big",
  "max", "min", "sup", "inf", "plus.big", "times.big", "or.big", "and.big",
];

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NOT_WORD_BEFORE = "(?<![\\p{L}\\p{N}\\p{M}])";

// ---- small predicates -------------------------------------------------------

/** mathed--math-line-p */
export const mathLineP = (b: Buf) => lineKind(b.text) === "math";

/** mathed--line-stops */
export const lineStops = (b: Buf) => caretStops(b.text);
/** mathed--move-stops: the stops for Left and Right, each place on screen once. */
export const moveStops = (b: Buf) => caretStops(b.text, true);

/** mathed--in-text-p: point is inside the words of a prose line. */
export function inTextP(b: Buf): boolean {
  const runs = prose(b.text);
  const col = b.point;
  return !!runs && runs.some((r) => (r[2] === "text" || r[2] === "prefix") && r[0] < col && col <= r[1]);
}

/** mathed--unclosed-p */
function unclosedP(tok: [number, number, string], text: string): boolean {
  const [bb, e] = tok;
  return e - bb === 1 || text[e - 1] !== '"' || text[e - 2] === "\\";
}

/** mathed--in-string-p */
export function inStringP(b: Buf): boolean {
  const col = b.point;
  return tokens(b.text).some((t) => t[2] === "string" && t[0] < col && (col < t[1] || (col === t[1] && unclosedP(t, b.text))));
}

/** mathed--in-unclosed-string-p */
export function inUnclosedStringP(b: Buf): boolean {
  const col = b.point;
  return tokens(b.text).some((t) => t[2] === "string" && t[0] < col && col <= t[1] && unclosedP(t, b.text));
}

/** mathed--string-at: the string token (BEG END) whose quote is at pos. */
function stringAt(b: Buf, pos: number): [number, number] | null {
  for (const [s, e, k] of tokens(b.text)) if (k === "string" && (s === pos || e - 1 === pos)) return [s, e];
  return null;
}

/** mathed--open-excess-p: more openers than closers of closer c's kind on the line. */
export function openExcessP(b: Buf, c: string): boolean {
  const open = Object.keys(PAIRS).find((k) => PAIRS[k] === c);
  let d = 0;
  for (const t of tokens(b.text)) {
    const ch = b.text[t[0]];
    if (t[2] === "call" && open === "(") d++;
    else if (t[2] === "char" && ch === open) d++;
    else if (t[2] === "char" && ch === c) d--;
  }
  return d > 0;
}

/** mathed--closer-matched-p: the closing bracket at pos has an opening one on its line. */
export function closerMatchedP(b: Buf, pos: number): boolean {
  let depth = 0, ok = true;
  for (const [s, , k] of tokens(b.text)) {
    if (!(s <= pos)) break;
    const ch = b.text[s];
    if (k === "call") depth++;
    else if (k === "char" && "([{".includes(ch)) depth++;
    else if (k === "char" && ")]}".includes(ch)) {
      if (s === pos) ok = depth > 0; else depth = Math.max(0, depth - 1);
    }
  }
  return ok;
}

/** mathed--structural-closer-p: the closer at pos ends a structure mathed builds. */
export function structuralCloserP(b: Buf, pos: number): boolean {
  const stack: [number, number][] = [];
  for (const [s, e, k] of tokens(b.text.slice(0, pos + 1))) {
    if (k === "call" || (k === "char" && "([{".includes(b.text[s]))) stack.push([s, e]);
    else if (k === "char" && ")]}".includes(b.text[s])) {
      if (s === pos) {
        const op = stack[stack.length - 1];
        if (!op) return false;
        if (["frac(", "^(", "_(", "/("].includes(b.text.slice(op[0], op[1]))) return true;
        for (let i = op[0]; i < op[1]; i++) if (b.getFlag(i, P_SLASH) || b.getFlag(i, P_DEN_GROUP)) return true;
        return false;
      }
      stack.pop();
    }
  }
  return false;
}

// ---- slots ------------------------------------------------------------------

/** mathed--slot-around: if point is at the end of a ^( _( /( slot, [open, close]. */
export function slotAround(b: Buf): [number, number] | null {
  if (b.charAfter() !== ")") return null;
  try {
    const open = backwardSexp(b.text, b.point + 1);
    const pc = b.charBefore(open);
    if (pc === "^" || pc === "_" || pc === "/") return [open, b.point];
  } catch (e) { if (!(e instanceof SexpError)) throw e; }
  return null;
}

/** mathed--single-atom-p */
export function singleAtomP(s0: string): boolean {
  const s = trim(s0);
  if (/^[0-9]+(?:\.[0-9]+)?$/.test(s)) return true;
  const m = matchAt(WORD_RE, s, 0);
  return !!m && m[0].length === s.length && validNameP(s);
}

/** mathed--simple-product-p: letters, digits and primes only: 2x, ipix, n'. */
export const simpleProductP = (s: string) => /^[\p{L}\p{Nd}'.]+$/u.test(trim(s));

/** mathed--at-one-atom-slot-end-p */
export function atOneAtomSlotEndP(b: Buf): boolean {
  const slot = slotAround(b);
  if (!slot || b.point !== slot[1]) return false;
  const op = b.charBefore(slot[0]);
  if (!(op === "^" || op === "_")) return false;
  if (b.getFlag(slot[0], P_GROUP) || b.getFlag(slot[0], P_LIMIT)) return false;
  const text = b.text.slice(slot[0] + 1, slot[1]);
  return singleAtomP(text) || (op === "^" && simpleProductP(text));
}

/** mathed--at-limit-slot-end-p */
export function atLimitSlotEndP(b: Buf, any = false): boolean {
  const slot = slotAround(b);
  return !!slot && b.point === slot[1] && b.getFlag(slot[0], P_LIMIT) && (any || !b.getFlag(slot[0], P_GROUP));
}

/** mathed--after-big-op-p: point follows a big operator, or its subscript. */
export function afterBigOpP(b: Buf): boolean {
  const re = new RegExp(`${NOT_WORD_BEFORE}(?:${BIG_OPS.map(reEsc).join("|")})(?:_\\([^()]*\\))?$`, "u");
  return re.test(b.before());
}

/** mathed--slot-text */
const slotText = (b: Buf) => { const s = slotAround(b)!; return b.text.slice(s[0] + 1, s[1]); };

/** mathed--extends-atom-p */
export function extendsAtomP(text: string, c: string): boolean {
  const nw = trim(text) + c;
  if (/^[0-9]+$/.test(nw)) return true;
  if (/^\p{L}+$/u.test(nw)) {
    for (const k of state.names) if (k.startsWith(nw)) return true;
    return state.userNames.some((k) => k.startsWith(nw));
  }
  return false;
}

/** mathed--paren-leaves-slot-p: a ( typed here, at the end of a one-symbol script or of a limit slot
 * whose last piece is one symbol, belongs after the script. */
export function parenLeavesSlotP(b: Buf): boolean {
  const slot = slotAround(b);
  if (!slot || b.point !== slot[1]) return false;
  const text = trim(slotText(b));
  if (atOneAtomSlotEndP(b)) return /^(?:[0-9]+(?:\.[0-9]+)?|\p{L})$/u.test(text);
  if (atLimitSlotEndP(b)) return /(?:^|[^\p{L}\p{Nd}])(?:\p{L}|[0-9]+)$/u.test(text);
  return false;
}

/** mathed--punct-leave: at the end of a one-symbol script or a slash denominator whose text ends in
 * sentence punctuation (. : ?) after a symbol (x_0. or 1/2.), move the punctuation out and leave the
 * slot. Returns true if it did. The app calls it before Enter too (mathed-newline). */
export function punctLeave(b: Buf): boolean {
  const p = b.charBefore();
  if (!(p === "." || p === ":" || p === "?") || b.charAfter() !== ")" || !(b.point > 1) ||
      b.charBefore(b.point - 1) === p) return false;
  const start = b.point;
  b.deleteChar(-1);
  let moved = false;
  if (b.charBefore() !== "(" && atOneAtomSlotEndP(b)) { b.forwardChar(); moved = true; }
  else {
    const den = slashDenominator(b);
    if (den !== null && !isBlank(den) && unitStart(trim(den), trim(den).length) === 0 &&
        !DEN_OPNAME_RE.test(trim(den))) { b.forwardChar(); moved = true; }
  }
  b.insert(p);
  if (!moved) b.point = start;
  return moved;
}

/** mathed--leave-one-atom-slot */
/** mathed--leave-one-atom-slot: step out of a one-symbol script, and out of the tower it sits in (x^(2^(3|)) + leaves both). */
export function leaveOneAtomSlot(b: Buf) {
  if (!atOneAtomSlotEndP(b)) return;
  b.forwardChar();
  while (atTowerSlotEndP(b)) b.forwardChar();
}

/** mathed--at-tower-slot-end-p: the end of a ^( or _( slot holding one symbol and the same script on it, x^(2^(3)|). */
export function atTowerSlotEndP(b: Buf): boolean {
  const slot = slotAround(b);
  if (!slot || b.point !== slot[1] || b.charBefore() !== ")") return false;
  const op = b.charBefore(slot[0]);
  if (!(op === "^" || op === "_")) return false;
  if (b.getFlag(slot[0], P_GROUP) || b.getFlag(slot[0], P_LIMIT)) return false;
  let inner: number;
  try { inner = backwardSexp(b.text, b.point); } catch (e) { if (e instanceof SexpError) return false; throw e; }
  return inner > slot[0] + 2 && b.charBefore(inner) === op && singleAtomP(b.text.slice(slot[0] + 1, inner - 1));
}

/** mathed--regroup-denominator */
function regroupDenominator(b: Buf) {
  if (b.charBefore() !== ")") return;
  let open: number;
  try { open = backwardSexp(b.text, b.point); } catch { return; }
  if (!(b.charAfter(open) === "(" && b.getFlag(open, P_DEN_GROUP))) return;
  const close = b.point - 1;
  const comma = findComma(b, open + 1, close, false);
  if (comma === null) return;
  b.removeFlag(open, P_DEN_GROUP);
  b.putFlag(open, P_SLASH);
  b.point = close;
  b.insert(")");
  // (save-excursion (goto-char (1+ comma)) (skip-chars-forward " ") (insert "("))
  let p = comma + 1;
  while (b.text[p] === " ") p++;
  const saved = b.point;
  b.point = p;
  b.insert("(");
  b.point = saved + (p <= saved ? 1 : 0);
}

/** The top-level comma between from and to, skipping bracketed groups and strings.
 * (The elisp loops each do this inline.) strict: a bad group is an error, else the search ends. */
function findComma(b: Buf, from: number, to: number, strict: boolean): number | null {
  let p = from;
  while (p < to) {
    const c = b.text[p];
    if (c === ",") return p;
    if ("([{\"".includes(c)) {
      try { p = forwardSexp(b.text, p); } catch (e) { if (strict) throw e; return null; }
    } else p++;
  }
  return null;
}

/** mathed--slash-denominator: at the end of the denominator of a frac( made by /, its text. */
export function slashDenominator(b: Buf): string | null {
  if (b.charAfter() !== ")") return null;
  const open = b.ppssOpen();
  if (open === null || !b.getFlag(open, P_SLASH)) return null;
  const end = b.point;
  let p = open + 1;
  let comma: number | null = null;
  while (comma === null && p < end) {
    const c = b.text[p];
    if (c === ",") comma = p;
    else if ("([{\"".includes(c)) { try { p = forwardSexp(b.text, p); } catch { p = end; } }
    else p++;
  }
  return comma !== null ? b.text.slice(comma + 1, end) : null;
}

/** mathed--insert-frac: insert frac(NUM, ) with the caret in the empty slot. */
export function insertFrac(b: Buf, num: string) {
  const start = b.point;
  b.insert(`frac(${num}, )`);
  b.putFlag(start + 4, P_SLASH);
  if (num === "") b.point = start + 5; else b.backwardChar(1);
}

// ---- mathed-insert ----------------------------------------------------------

const FN_NAMES_RE = "sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|log|ln|exp|arcsin|arccos|arctan";
const FN_START_RE = new RegExp(
  `(?:^|[^\\p{L}\\p{Nd}])((?:${FN_NAMES_RE})[ \\t]+|(?:partial|dif|d)(?:\\^\\([0-9]+\\))?[ \\t]*)$`, "du");
const DEN_OPNAME_RE = /^(?:partial|dif|sin|cos|tan|log|ln|exp)(?:\^\([0-9]+\))?$/;

/** Selection for the region clauses of mathed-insert. */
export type Region = { b: number; e: number } | null;

/** mathed-insert. c is the typed character. Returns nothing; b is edited in place. */
export function mathedInsert(b: Buf, c: string, region: Region = null) {
  const pair = PAIRS[c];
  const t = () => b.text;
  // In the words of a prose line every key is just a letter.
  if (!region && inTextP(b)) { selfInsert(b, c); return; }
  if (region && "(/^_[\"".includes(c)) {
    const text = t().slice(region.b, region.e);
    b.deleteRegion(region.b, region.e);
    b.point = region.b;
    if (c === "/") insertFrac(b, stripParens(text));
    else if (c === "^" || c === "_") { b.insert(`(${text})${c}()`); b.backwardChar(); }
    else b.insert(c + text + pair);
    return;
  }
  if (region) { b.deleteRegion(region.b, region.e); mathedInsert(b, c, null); return; }
  const isCloser = c === ")" || c === "]" || c === "}";
  // A closer typed where its ghost stands makes the ghost real.
  if (isCloser && ghostAtPoint(b)?.closer === c) { selfInsert(b, c); return; }
  // f(x^2) and E[X^2]: a closer typed after a one-symbol script leaves
  // the script, then closes the bracket outside it if one is open.
  if (isCloser && (atOneAtomSlotEndP(b) || atLimitSlotEndP(b, true))) {
    b.forwardChar();
    if (b.charAfter() === c) b.forwardChar(); // e^(-x^2): close the group too
    else if (openExcessP(b, c)) mathedInsert(b, c);
    return;
  }
  // A closer typed at the end of a frac( that / made closes the bracket outside it.
  if (isCloser && b.charAfter() === ")") {
    const open = b.ppssOpen();
    if (open !== null && (b.getFlag(open, P_SLASH) || b.getFlag(open, P_DEN_GROUP)) &&
        (c !== ")" || b.charAfter(b.point + 1) === ")" || openExcessP(b, c))) {
      // 1/(x+1) typed with its own parentheses: this closer only steps out of the frac(.
      const own = b.getFlag(open, P_DEN_GROUP);
      b.forwardChar();
      if (!own) { if (b.charAfter() === c && !openExcessP(b, c)) b.forwardChar(); else mathedInsert(b, c); }
      return;
    }
  }
  // Typing a closer that is already there steps over it, unless the line still has an opener waiting for one.
  if ((isCloser || c === '"') && b.charAfter() === c && (c === '"' || !openExcessP(b, c))) { b.forwardChar(); return; }
  // Inside "a string" every key is just a letter; a quote is escaped.
  if (inStringP(b)) {
    if (c === '"' && b.charBefore() !== "\\" && !inUnclosedStringP(b)) b.insert('\\"');
    else selfInsert(b, c);
    return;
  }
  // frac(a, b) typed out in full: step over the template's comma, and a ) typed with the second slot still empty drops it.
  if (c === "," && b.lookingAt(", ")) { b.forwardChar(2); return; }
  if (c === ")" && b.lookingAt(", )")) { b.deleteChar(2); b.forwardChar(); return; }
  if (c === " " && b.charBefore() === " " && b.charBefore(b.point - 1) === ",") return;
  // ( in an empty ^( _( /( slot: the slot already is a group; keep it open for more than one symbol.
  if (c === "(" && b.charAfter() === ")" && "^_/".includes(b.charBefore(b.point - 1) ?? "\0") &&
      b.charBefore() === "(" && !b.getFlag(b.point - 1, P_GROUP)) {
    b.putFlag(b.point - 1, P_GROUP);
    return;
  }
  // ( in an empty frac slot: the slot is a group already.
  if (c === "(" && (b.charAfter() === ")" || b.charAfter() === ",")) {
    const open = b.ppssOpen();
    if (open !== null && /(?:frac|binom|root)$/.test(b.before(open)) &&
        /(?:\(|, )$/.test(b.before().slice(Math.max(0, b.point - 2))) && b.getFlag(open, P_SLASH)) {
      b.removeFlag(open, P_SLASH);
      b.putFlag(open, P_DEN_GROUP);
      return;
    }
  }
  if (c === "/") {
    // The unit before the caret becomes the numerator of a real frac(, so the
    // numerator stays editable. x^2/y: leave the script first.
    leaveOneAtomSlot(b);
    const sp = b.point;
    b.skipBackward(" \t", 0);
    b.deleteRegion(b.point, sp);
    const line = b.before();
    let ns = unitStart(line, line.length);
    // sin x/x: the function name goes with its argument.
    const m = FN_START_RE.exec(line.slice(0, ns));
    if (m) ns = (m as any).indices[1][0];
    const num = stripParens(line.slice(ns));
    b.deleteRegion(ns, b.point);
    insertFrac(b, num);
    return;
  }
  if (c === "^" || c === "_") {
    // integral_a^b and x_1^2: the other script after a one-symbol script slot starts that script instead of nesting.
    if (atLimitSlotEndP(b)) b.forwardChar();
    // x^2y^3: the y left in the exponent takes the new power instead.
    // x^2^3 and e^x^2: one symbol and the same script again nests, x^(2^(3)), a tower.
    else if (c === "^" && atOneAtomSlotEndP(b) && b.charBefore(slotAround(b)![0]) === "^") {
      const slot = slotAround(b)!;
      const text = b.text.slice(slot[0] + 1, slot[1]);
      const pieces = rawPieces(trim(text));
      if (pieces && pieces.length > 1) {
        const last = pieces[pieces.length - 1];
        b.deleteRegion(b.point - last.length, b.point);
        b.forwardChar();
        b.insert(last);
      }
    }
    // x_1_2 nests the same way.
    else if (atOneAtomSlotEndP(b) && b.charBefore(slotAround(b)![0]) === c) { /* nest */ }
    else leaveOneAtomSlot(b);
    // 1/(x+1)^2: the square belongs to the denominator, in parentheses.
    regroupDenominator(b);
    // sum_n=1^N: the scripts of a big operator are limits, which keep = < -> and end at a space.
    const limit = afterBigOpP(b);
    b.insert(c + "()");
    b.backwardChar();
    if (limit) b.putFlag(b.point - 1, P_LIMIT);
    return;
  }
  // x^2(x+1), L^p(Omega), sin^2(x): a bracket right after a one-symbol script ends the script.
  if (c === "(" && parenLeavesSlotP(b)) { b.forwardChar(); mathedInsert(b, c); return; }
  // frac( binom( root( come with both slots, even with single brackets.
  if (c === "(" && TWO_SLOT.includes(trailingSymbol(b.before()).name)) {
    b.insert("(, )");
    b.backwardChar(3);
    return;
  }
  if (!state.pairBrackets && pair) { selfInsert(b, c); return; }
  if (pair) { b.insert(c + pair); b.backwardChar(); return; }
  // Let x_0. Then: sentence punctuation ends up outside the slot.
  if (c === " ") punctLeave(b);
  // x^2+ and x^2 y mean x² + ... and x² y, as in typst: an operator or a space
  // after a one-symbol slot leaves the slot first. x^2y and x_1x_2: a symbol that
  // cannot join the script's one symbol starts a new factor (e^pi stays).
  if (atOneAtomSlotEndP(b) && isCatLetterOrDigit(c) && b.charBefore(slotAround(b)![0]) === "_" &&
      !extendsAtomP(slotText(b), c)) leaveOneAtomSlot(b);
  // A limit ends at a space: sum_n=1 a_n, sum_i,j a_ij.
  if (c === " " && atLimitSlotEndP(b)) b.forwardChar();
  if ("+-=<>,; |".includes(c) && !atLimitSlotEndP(b, true)) {
    leaveOneAtomSlot(b);
    // Likewise 1/2+ and 1/x^2+ : leave the denominator of a frac( that / made.
    const den = slashDenominator(b);
    if (den !== null && !isBlank(den) && unitStart(trim(den), trim(den).length) === 0 &&
        !(c === " " && DEN_OPNAME_RE.test(trim(den)))) b.forwardChar();
  }
  selfInsert(b, c);
}

/** self-insert-command: inherits text properties from the character before. */
function selfInsert(b: Buf, c: string) { b.insert(c, true); }

// ---- deletion ---------------------------------------------------------------

/** mathed--unfrac: at the start of the second slot of frac( or binom( (backward), or the
 * end of the first (forward), remove the fraction and keep both parts side by side. */
export function unfrac(b: Buf, dir: "backward" | "forward"): boolean {
  const open = b.ppssOpen();
  let head: number | null = null;
  if (open !== null) {
    const ts = trailingSymbol(b.before(open));
    if (["frac", "binom", "dfrac", "tfrac"].includes(ts.name)) head = ts.start;
  }
  let close: number | null = null;
  if (head !== null) { try { close = forwardSexp(b.text, open!) - 1; } catch { close = null; } }
  const comma = close !== null ? findComma(b, open! + 1, close, true) : null;
  if (comma === null || close === null) return false;
  let denStart = comma + 1;
  while (b.text[denStart] === " " || b.text[denStart] === "\t") denStart++;
  let numEnd = comma;
  while (numEnd > open! && isSpaceTab(b.text[numEnd - 1])) numEnd--;
  if (!(dir === "backward" ? b.point === denStart : b.point === numEnd)) return false;
  const num = trim(b.text.slice(open! + 1, comma));
  const den = trim(b.text.slice(comma + 1, close));
  b.deleteRegion(head!, close + 1);
  b.point = head!;
  b.insert(num);
  let at = b.point;
  if (!(num === "" || den === "")) b.insert(" ");
  if (dir === "backward") at = b.point;
  b.insert(den);
  b.point = at;
  return true;
}

/** mathed--delete-span: delete b..e; removing an opening bracket removes its closer (and frac's comma) too. */
export function deleteSpan(buf: Buf, b: number, e: number) {
  const text = buf.text.slice(b, e);
  let close: number | null = null;
  if (/[([{]$/.test(text) && (state.pairBrackets || [...trim(text)].length > 1)) {
    try { close = forwardSexp(buf.text, e - 1) - 1; } catch { close = null; }
  }
  const two = close !== null && new RegExp(`(?:^|${NOT_WORD_BEFORE})(?:${TWO_SLOT.join("|")})\\($`, "u").test(text);
  if (/^[\])}]+$/.test(text) && [...Array(e - b).keys()].every((k) => closerMatchedP(buf, b + k))) {
    buf.point = e; // a closer with an opener is stepped over
  } else if (text.endsWith('"') && stringAt(buf, e - 1)) {
    // A quote: an opening one takes its closing one along, a closing one is stepped over.
    const [sb, se] = stringAt(buf, e - 1)!;
    if (sb === e - 1 && se - sb > 1 && buf.text[se - 1] === '"') {
      buf.deleteRegion(se - 1, se);
      buf.deleteRegion(b, e);
    } else if (sb === e - 1) buf.deleteRegion(b, e); // unclosed: just the quote
    else buf.point = buf.point > b ? b : e;
  } else if (close !== null) {
    const saved = buf.point;
    buf.deleteRegion(close, close + 1);
    if (two) {
      let comma: number | null = null;
      let p = e;
      while (comma === null && p < close) {
        const c = buf.text[p];
        if (c === ",") comma = p;
        else if ("([{\"".includes(c)) p = forwardSexp(buf.text, p);
        else p++;
      }
      if (comma !== null) {
        buf.deleteRegion(comma, comma + 1);
        if (buf.text[comma] !== " ") buf.insertAt(comma, " ");
      }
    }
    buf.point = saved; // save-excursion; the region deleted next is at or before point
    buf.deleteRegion(b, e);
  } else buf.deleteRegion(b, e);
}

/** mathed-delete-backward. Returns "join" when point is at the start of the line and the
 * caller must delete the newline before it. */
export function deleteBackward(b: Buf, region: Region = null): "join" | void {
  if (region) { b.deleteRegion(region.b, region.e); return; }
  const stopsL = lineStops(b);
  let prev: number | undefined;
  for (let i = stopsL.length - 1; i >= 0; i--) if (stopsL[i] < b.point) { prev = stopsL[i]; break; }
  const before = b.charBefore();
  if (b.point === 0) return "join";
  if (!mathLineP(b)) { b.deleteChar(-1); return; }
  // At the start of a denominator: remove the fraction bar.
  if (unfrac(b, "backward")) return;
  // An empty pair: remove it, and the name or ^ _ / that opened it.
  if (prev !== undefined && b.charAfter() !== undefined && ")]}\"".includes(b.charAfter()!)) {
    const open = b.text.slice(prev, b.point);
    if (/[([{"]$/.test(open) && PAIRS[open[open.length - 1]] === b.charAfter()) { b.deleteRegion(prev, b.point + 1); return; }
  }
  // frac( with its comma template still empty
  if (prev !== undefined && b.lookingAt(", )") && /\($/.test(b.text.slice(prev, b.point))) {
    b.deleteRegion(prev, b.point + 3);
    return;
  }
  // A stray closer with no opener is just deleted.
  if (before && ")]}".includes(before) && !closerMatchedP(b, b.point - 1)) { b.deleteChar(-1); return; }
  // A bracket you typed is deleted like any symbol; a structure's own closer (frac, ^( _( ) is stepped into instead.
  if (before && ")]}".includes(before) && !state.pairBrackets && !structuralCloserP(b, b.point - 1)) { b.deleteChar(-1); return; }
  if (before && ")]}".includes(before)) { b.backwardChar(); return; }
  if (before === '"' && b.point > 1 && tokens(b.text).some((t) => t[2] === "string" && t[1] === b.point)) { b.backwardChar(); return; }
  if (prev !== undefined) { deleteSpan(b, prev, b.point); return; }
  b.deleteChar(-1);
}

/** mathed-delete-forward. Returns "join" at the end of the line. */
export function deleteForward(b: Buf, region: Region = null): "join" | void {
  if (region) { b.deleteRegion(region.b, region.e); return; }
  if (b.point >= b.length) return "join";
  if (!mathLineP(b)) { b.deleteChar(1); return; }
  if (unfrac(b, "forward")) return;
  const next = lineStops(b).find((p) => p > b.point);
  if (next !== undefined) deleteSpan(b, b.point, next); else b.deleteChar(1);
}

// ---- a/b -> frac(a, b) --------------------------------------------------------

/** mathed--has-slash-p */
export const hasSlashP = (b: Buf) => /(^|[^/])\//.test(b.text);

/** mathed--convert-one-slash: turn the first a/b in the math of this line into frac(a, b),
 * keeping point in the same part. */
export function convertOneSlash(buf: Buf): boolean {
  const line = buf.text;
  const runs: Run[] = prose(line) ?? [[0, line.length, "math"]];
  let found: [number, number, number] | null = null;
  for (const [b, e, kind] of runs) {
    if (found) break;
    if (kind !== "math") continue;
    const s = line.slice(b, e);
    for (const [tb, , tk] of tokens(s)) {
      if (found) break;
      if ((tk === "char" || tk === "call") && s[tb] === "/" && !(tb > 0 && s[tb - 1] === "/")) {
        let j = tb;
        while (j > 0 && isSpaceTab(s[j - 1])) j--;
        const ns = unitStart(s, j);
        const de = unitEnd(s, tb + 1);
        // and/or, he/she, km/h: nothing to divide
        if (!(isBlank(s.slice(ns, tb)) || isBlank(s.slice(tb + 1, de)))) found = [b + ns, b + tb, b + de];
      }
    }
  }
  if (!found) return false;
  const [ns, sl, de] = found;
  const numRaw = line.slice(ns, sl);
  const denRaw = line.slice(sl + 1, de);
  const num = stripParens(numRaw);
  const den = stripParens(denRaw);
  const nw = `frac(${num}, ${den})`;
  const col = buf.point;
  let newcol: number;
  if (col <= ns) newcol = col;
  else if (col > de) newcol = col + (nw.length - (de - ns));
  else if (col <= sl) { // in the numerator
    newcol = ns + 5 + Math.min(num.length, Math.max(0, col - ns - (num === trim(numRaw) ? 0 : 1)));
  } else { // in the denominator
    const lead = denRaw.length - trimLeft(denRaw).length;
    newcol = ns + 5 + num.length + 2 +
      Math.min(den.length, Math.max(0, col - sl - 1 - lead - (den === trim(denRaw) ? 0 : 1)));
  }
  buf.point = ns;
  buf.deleteRegion(ns, de);
  buf.insert(nw);
  buf.point = newcol;
  return true;
}

/** mathed--convert-slashes */
export function convertSlashes(b: Buf): boolean {
  let n = 0;
  while (n < 50 && convertOneSlash(b)) n++;
  return n > 0;
}

// ---- moving -----------------------------------------------------------------

/** mathed--snap: move point to the nearest caret stop on its line. */
export function snap(b: Buf) {
  if (!mathLineP(b)) return;
  const st = lineStops(b);
  if (st.includes(b.point)) return;
  b.point = st.reduce((a, c) => (Math.abs(a - b.point) <= Math.abs(c - b.point) ? a : c));
}

/** mathed-forward. Returns "next-line" when point is at the end of the line. */
export function forward(b: Buf): "next-line" | void {
  if (!mathLineP(b)) { if (b.point < b.length) b.forwardChar(); else return "next-line"; return; }
  const next = moveStops(b).find((p) => p > b.point);
  if (next !== undefined) b.point = next; else return "next-line";
}

/** mathed--ghost-at-point: the innermost ghost closer standing at point, if any. */
export function ghostAtPoint(b: Buf) {
  if (!mathLineP(b)) return undefined;
  return ghosts(b.text).find((g) => g.at === b.point);
}

/** mathed--commit-ghost: with the caret at a ghost closer, make it real and move past it. Returns true if it did. */
export function commitGhost(b: Buf): boolean {
  const g = ghostAtPoint(b);
  if (!g) return false;
  b.insert(g.closer);
  return true;
}

/** mathed-forward as the app uses it with ghost brackets: at a ghost closer, make it real and step past it
 * (the buffer changes: run it inside an edit). Otherwise as forward(). */
export function forwardCommit(b: Buf): "next-line" | "committed" | void {
  if (mathLineP(b) && commitGhost(b)) return "committed";
  return forward(b);
}

/** mathed-next-slot: jump past the next comma, semicolon or closing paren on the line; at a ghost closer,
 * make it real and step past it (the buffer changes: run it inside an edit). */
export function nextSlot(b: Buf): "committed" | void {
  if (mathLineP(b) && commitGhost(b)) return "committed";
  const eol = b.length;
  const m = /[,;)&]/.exec(b.text.slice(b.point));
  if (m) { b.point += m.index + 1; while (b.text[b.point] === " " && b.point < eol) b.point++; }
  else b.point = eol;
  // After x_(n+1) comes ^: no stop there, so go on to the next one.
  const st = lineStops(b);
  if (!st.includes(b.point)) b.point = st.find((p) => p > b.point) ?? eol;
}

/** mathed-backward. Returns "prev-line" at the start of the line. */
export function backward(b: Buf): "prev-line" | void {
  if (!mathLineP(b)) { if (b.point > 0) b.backwardChar(); else return "prev-line"; return; }
  const st = moveStops(b);
  for (let i = st.length - 1; i >= 0; i--) if (st[i] < b.point) { b.point = st[i]; return; }
  return "prev-line";
}

/** State kept between commands: mathed--last. */
export class Session {
  b: Buf;
  private last: number | null = null;
  constructor(b: Buf) { this.b = b; }
  /** Call before a command in a session whose first post-command already happened (the web editor). */
  markStart() { this.last = this.b.tick; }

  /** mathed--post-command: after an edit, old-style a/b become frac( (not after undo), then snap. */
  postCommand(undo = false, hasSelection = false) {
    const b = this.b;
    if (this.last !== null && this.last !== b.tick && !undo && hasSlashP(b)) convertSlashes(b);
    if (!hasSelection) snap(b);
    this.last = b.tick;
  }
}

/** Type a string char by char, as the conformance harness does (ty). */
export function typeString(b: Buf, str: string, session = new Session(b)): Session {
  for (const c of str) {
    mathedInsert(b, c);
    session.postCommand();
  }
  return session;
}
