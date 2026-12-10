// Turning a line into typst: holes, unclosed calls, markers. Ported from mathed.el.
import { HOLE, MARK, PAIRS, RAW_CLOSE, RAW_OPEN, isCatLetterOrDigit } from "./chars";
import { GREEK_LETTERS, rawPieces, rawPiece } from "./raw";
import { opts, state } from "./state";
import { Tok, aliasText, markCols, tokens } from "./tokens";

/** mathed--add-holes: put a hole into each empty slot of s. Marks count as empty space. */
export function addHoles(s: string): string {
  const sp = `[ \\t${MARK}]*`;
  const re = new RegExp(`(^|[(,;&_/^])(${sp})([),;&]|\\\\(?:[ \\t${MARK}]|$)|$)`, "g");
  let start = 0;
  while (start <= s.length) {
    re.lastIndex = start;
    const m = re.exec(s);
    if (!m) break;
    const b1 = m.index, e1 = b1 + m[1].length;
    const b2 = e1, e2 = b2 + m[2].length;
    const pos = e2;
    const script = e1 > b1 && "^_/".includes(s[b1]);
    if (e1 === b1 && e2 === s.length) {
      start = s.length + 1; // whole line empty: no hole
    } else if (script) {
      // x^ with nothing after: group mark and hole so both go up.
      s = s.slice(0, b2) + "(" + m[2] + HOLE + ")" + s.slice(pos);
      start = pos + 3;
    } else {
      s = s.slice(0, pos) + HOLE + s.slice(pos);
      start = pos + 1;
    }
  }
  // A leading ^ _ / with nothing before it.
  const lead = new RegExp(`^${sp}[_/^]`).exec(s);
  if (lead) {
    const pos = lead[0].length - 1;
    s = s.slice(0, pos) + HOLE + s.slice(pos);
  }
  return s;
}

/** mathed--functions: typst math names that are functions, so NAME( is a call typst must see closed. */
export const FUNCTIONS = [
  "equation", "text", "lr", "mid", "attach", "stretch", "scripts", "limits", "accent", "underline",
  "overline", "underbrace", "overbrace", "underbracket", "overbracket", "underparen", "overparen",
  "undershell", "overshell", "cancel", "frac", "binom", "vec", "mat", "cases", "root", "class", "op",
  "primes", "abs", "norm", "round", "floor", "ceil", "sqrt", "upright", "bold", "italic", "serif", "sans",
  "scr", "cal", "frak", "mono", "bb", "display", "inline", "script", "sscript", "box", "h", "hat", "tilde",
  "dot", "ddot", "arrow", "macron", "breve", "acute", "grave", "circle", "caron",
];

type StackItem = { ti: number; kind: "call" | "char"; name: string; ch: string };

/** mathed--close-open-calls. out holds one string per token and is edited in place. */
export function closeOpenCalls(toks: Tok[], s: string, out: string[]): string {
  if (opts.ghosts) return ghostClose(toks, s, out);
  let stack: StackItem[] = [];
  toks.forEach(([b, e, kind], ti) => {
    if (kind === "call") stack.push({ ti, kind: "call", name: s.slice(b, e - 1), ch: "" });
    else if (kind === "char" && "([{".includes(s[b])) stack.push({ ti, kind: "char", name: "", ch: s[b] });
    else if (kind === "char" && ")]}".includes(s[b])) stack.pop();
  });
  // stack is innermost-last here; elisp's is innermost-first before nreverse, so this is "outermost first".
  const needs = (it: StackItem) =>
    it.kind === "call" &&
    (["^", "_", "/"].includes(it.name) || FUNCTIONS.includes(it.name) || state.userNames.includes(it.name) || it.name.length === 0);
  const first = stack.findIndex(needs);
  let closers = "";
  // Unclosed symbol( : a space keeps typst from reading a call.
  for (const it of stack) {
    if (it.kind === "call" && !needs(it) && it.name.length > 1) out[it.ti] = out[it.ti].replace(/\($/, " (");
  }
  if (first >= 0) {
    for (const it of stack.slice(first).reverse()) closers += it.kind === "char" ? PAIRS[it.ch] : ")";
  }
  return closers;
}

const isSp = (c: string) => c === " " || c === "\t";

function gapTok(s: string, tok: Tok) {
  return tok[2] === "mark" || tok[2] === "hole" || (tok[2] === "char" && isSp(s[tok[0]]));
}

/** mathed--near-kind */
export function nearKind(toks: Tok[], i: number, dir: number, kinds: string[]): boolean {
  let j = i + dir;
  let found: Tok | undefined;
  while (j >= 0 && j < toks.length && !found) {
    const tok = toks[j];
    if (tok[2] === "mark" || tok[2] === "hole") j += dir;
    else found = tok;
  }
  return !!found && kinds.includes(found[2]);
}

/** mathed--visible-space-p */
export function visibleSpaceP(s: string, toks: Tok[], ti: number): boolean {
  let j = ti + 1, k = ti - 1;
  while (j < toks.length && gapTok(s, toks[j])) j++;
  while (k >= 0 && gapTok(s, toks[k])) k--;
  const next = j < toks.length ? toks[j] : undefined;
  const prev = k >= 0 ? toks[k] : undefined;
  const term = (tok: Tok | undefined, closing: boolean) => {
    if (!tok) return false;
    if (tok[2] === "raw") return true;
    if (!closing && tok[2] === "call" && tok[1] - tok[0] === 2) return true; // g(x)
    if (tok[2] === "word") {
      const w = s.slice(tok[0], tok[1]);
      if ([...w].length === 1 || GREEK_LETTERS.includes(w)) return true;
    }
    if (tok[2] === "char") {
      const c = s[tok[0]];
      return isCatLetterOrDigit(c) || (closing ? ")]}|" : "([{").includes(c);
    }
    return false;
  };
  return term(prev, true) && term(next, false);
}

/** mathed--times-star-p */
export function timesStarP(s: string, toks: Tok[], ti: number): boolean {
  let j = ti + 1, k = ti - 1;
  while (j < toks.length && gapTok(s, toks[j])) j++;
  while (k >= 0 && gapTok(s, toks[k])) k--;
  const next = j < toks.length ? toks[j] : undefined;
  const prev = k >= 0 ? toks[k] : undefined;
  if (!prev || !next) return false;
  const pc = s[prev[0]];
  if (!(["word", "raw", "string"].includes(prev[2]) ||
        (prev[2] === "char" && (isCatLetterOrDigit(pc) || ")]}|!'".includes(pc))))) return false;
  if (prev[0] > 0 && "^_".includes(s[prev[0] - 1])) return false;
  const nc = s[next[0]];
  if (["word", "raw", "string", "call"].includes(next[2])) return true;
  if (next[2] === "char") {
    if (isCatLetterOrDigit(nc) || "([{|".includes(nc)) return true;
    // a sign glued to what follows: 3 * -2, not f* + g
    if (nc === "-" || nc === "+") {
      let q = next[0] + 1;
      while (q < s.length && (s[q] === MARK || s[q] === HOLE)) q++;
      return q < s.length && !isSp(s[q]);
    }
  }
  return false;
}

/** mathed--fn-paren-p */
export function fnParenP(s: string, toks: Tok[], ti: number): boolean {
  if (!(ti > 0 && ti + 1 < toks.length)) return false;
  if (toks[ti - 1][2] !== "raw") return false;
  const nx = toks[ti + 1];
  if (!(nx[2] === "char" && s[nx[0]] === "(")) return false;
  const pt = toks[ti - 1];
  const w = s.slice(pt[0], pt[1]).replace(new RegExp(`[${MARK}${RAW_OPEN}${RAW_CLOSE}]`, "g"), "");
  const pieces = rawPieces(w);
  const last = pieces && pieces.length ? pieces[pieces.length - 1] : undefined;
  return !!last && [...last].length > 1 && !GREEK_LETTERS.includes(last);
}

/** mathed--unary-after-p */
export function unaryAfterP(s: string, toks: Tok[], ti: number): boolean {
  let j = ti + 1, k = ti - 1;
  while (j < toks.length && (toks[j][2] === "mark" || toks[j][2] === "hole" || isSp(s[toks[j][0]]))) j++;
  while (k >= 0 && (toks[k][2] === "mark" || toks[k][2] === "hole" || (toks[k][2] === "char" && isSp(s[toks[k][0]])))) k--;
  const next = j < toks.length ? toks[j] : undefined;
  const prev = k >= 0 ? toks[k] : undefined;
  if (!next) return false;
  if (!["-", "+", "+-", "-+"].includes(s.slice(next[0], next[1]))) return false;
  return (
    !prev ||
    prev[2] === "call" ||
    (prev[2] === "op" && s[prev[0]] !== "\\") ||
    (prev[2] === "char" && "([{,;&=<>:+-*".includes(s[prev[0]]))
  );
}

/** mathed--slot-names: calls whose closing paren mathed itself puts in the text. */
export const SLOT_NAMES = ["^", "_", "/", "frac", "binom", "root", "dfrac", "tfrac"];
/** mathed--two-slot-names */
const TWO_SLOT_NAMES = ["frac", "binom", "root", "dfrac", "tfrac"];

/** mathed--needs-close-p: NAME( is a typst function, its parens are never drawn. */
const needsCloseP = (name: string) =>
  ["^", "_", "/"].includes(name) || FUNCTIONS.includes(name) || state.userNames.includes(name) || name.length === 0;

/** A bracket without a closer: open is the token index of the opener, at the index of the token its
 * ghost closer stands before (toks.length for the end of the line). */
export type Ghost = { open: number; at: number };

/** mathed--ghost-plan: the unclosed brackets of toks (of line s), innermost first. Brackets pair as typed
 * (a closer takes the nearest opener), except that a slot call (^( _( /( frac( ...) whose closer is the
 * last real token takes it: an opener typed inside the slot is the unclosed one, and its ghost stands
 * before the slot's closer (or before the template comma of a frac numerator). */
export function ghostPlan(toks: Tok[], s: string): Ghost[] {
  const n = toks.length;
  const stack: { ti: number; name: string | null }[] = []; // innermost last
  const pairs = new Map<number, number>(); // opener -> closer
  const closerOf = new Map<number, number>(); // closer -> opener
  toks.forEach(([b, e, kind], ti) => {
    if (kind === "call") stack.push({ ti, name: s.slice(b, e - 1) });
    else if (kind === "char" && "([{".includes(s[b])) stack.push({ ti, name: null });
    else if (kind === "char" && ")]}".includes(s[b])) {
      const o = stack.pop();
      if (o) { pairs.set(o.ti, ti); closerOf.set(ti, o.ti); }
    }
  });
  const unmatched = (items: typeof stack, at: number): Ghost[] => items.slice().reverse().map((it) => ({ open: it.ti, at }));
  let slotIdx = -1;
  for (let i = stack.length - 1; i >= 0; i--) {
    const nm = stack[i].name;
    if (nm !== null && SLOT_NAMES.includes(nm)) { slotIdx = i; break; }
  }
  let last = n - 1;
  while (last >= 0 && (["mark", "hole", "comment"].includes(toks[last][2]) ||
    (toks[last][2] === "char" && (s[toks[last][0]] === " " || s[toks[last][0]] === "\t")))) last--;
  let pairOpen: number | undefined;
  if (slotIdx >= 0 && last >= 0 && toks[last][2] === "char" && s[toks[last][0]] === ")") {
    const o = closerOf.get(last);
    if (o !== undefined && o > stack[slotIdx].ti) pairOpen = o;
  }
  if (pairOpen === undefined) return unmatched(stack, n);
  const slot = stack[slotIdx];
  const inner = stack.slice(slotIdx + 1);
  const outer = stack.slice(0, slotIdx);
  let at = last;
  const commaP = (i: number) => toks[i][2] === "char" && s[toks[i][0]] === ",";
  const skipPairs = (from: number, to: number, f: (i: number) => void) => {
    let i = from;
    while (i < to) {
      const c = pairs.get(i);
      if (c !== undefined) i = c + 1; else { f(i); i++; }
    }
  };
  // frac((a+b, ): the ghost goes before the comma of the template.
  if (TWO_SLOT_NAMES.includes(slot.name!)) {
    let before = 0;
    skipPairs(slot.ti + 1, pairOpen, (i) => { if (commaP(i)) before++; });
    if (before === 0) {
      let found: number | undefined;
      skipPairs(pairOpen + 1, last, (i) => { if (found === undefined && commaP(i)) found = i; });
      if (found !== undefined) at = found;
    }
  }
  return [
    { open: pairOpen, at },
    ...inner.slice().reverse().map((it) => ({ open: it.ti, at })),
    ...unmatched(outer, n),
  ];
}

/** mathed--ghost-closer: the closing character for the opener at token index open. */
export function ghostCloser(toks: Tok[], s: string, open: number): string {
  const [b, , kind] = toks[open];
  return kind === "call" ? ")" : PAIRS[s[b]];
}

/** mathed--ghost-drawn-p: the closer shows in the picture (a bracket, or the paren of phi( sin(), not of a function. */
function ghostDrawnP(toks: Tok[], s: string, open: number): boolean {
  const [b, e, kind] = toks[open];
  return kind === "char" || !needsCloseP(s.slice(b, e - 1));
}

/** mathed--ghost-close: the ghost-bracket version of closeOpenCalls. Every unclosed bracket gets its closer,
 * dim when it shows; a bracket that shows is written lr(\( ... #gp;) so it sizes to its content. out is
 * edited in place; returns the closers to append at the end of the line. */
function ghostClose(toks: Tok[], s: string, out: string[]): string {
  const n = toks.length;
  let closers = "";
  const atToken = new Map<number, string>();
  for (const { open, at } of ghostPlan(toks, s)) {
    const [b, e, kind] = toks[open];
    const closer = ghostCloser(toks, s, open);
    let text: string;
    if (!ghostDrawnP(toks, s, open)) text = closer;
    else {
      let lr = true;
      for (let i = open + 1; i < at; i++) if (toks[i][2] === "char" && s[toks[i][0]] === "&") { lr = false; break; }
      const name = kind === "call" ? s.slice(b, e - 1) : null;
      if (lr) {
        out[open] = kind === "call" ? out[open].slice(0, -1) + " lr(\\(" : "lr(\\" + s[b];
        // ; between the arguments of lr( would split them
        let depth = 0;
        for (let i = open + 1; i < at; i++) {
          const [tb, , tk] = toks[i];
          const c = tk === "char" ? s[tb] : "";
          if (tk === "call" || (c !== "" && "([{".includes(c))) depth++;
          else if (c !== "" && ")]}".includes(c)) depth--;
          else if (c === ";" && depth <= 0) out[i] = "\\;";
        }
      } else if (kind === "call" && name!.length > 1) out[open] = out[open].replace(/\($/, " (");
      text = `#${closer === ")" ? "gp" : closer === "]" ? "gb" : "gc"};` + (lr ? ")" : "");
    }
    if (at >= n) closers += text;
    else atToken.set(at, (atToken.get(at) ?? "") + text);
  }
  for (const [at, text] of atToken) out[at] = text + out[at];
  return closers;
}

/** mathed--ghosts: the unclosed brackets of math line s as {open, at, closer} in columns, innermost first. */
export function ghosts(line: string): { open: number; at: number; closer: string }[] {
  if (!opts.ghosts) return [];
  const toks = tokens(line);
  return ghostPlan(toks, line).map((g) => ({
    open: toks[g.open][0],
    at: g.at >= toks.length ? line.length : toks[g.at][0],
    closer: ghostCloser(toks, line, g.open),
  }));
}

/** mathed--close-ghosts: line with its ghost closers written out as real characters (for export). */
export function closeGhosts(line: string): string {
  const gs = ghosts(line).map((g, i) => ({ ...g, i }));
  if (gs.length === 0) return line;
  // from the right; at one column the outermost first, so the innermost ends up leftmost
  gs.sort((a, b) => (a.at === b.at ? b.i - a.i : b.at - a.at));
  for (const g of gs) line = line.slice(0, g.at) + g.closer + line.slice(g.at);
  return line;
}

/** mathed--marked: Typst math body for line with a #mk(COL) marker at every stop.
 * offset is added to every COL, for a piece cut from a longer line. */
export function marked(line: string, offset = 0): string {
  const cols = markCols(line);
  const colSet = new Set(cols);
  const raws: [number, number][] = [];
  for (const [b, e, kind] of tokens(line)) if (kind === "raw") raws.push([b, e]);
  // Copy line with a mark at every stop, and unknown words fenced so
  // marks inside them do not split them into valid single letters.
  let s0 = "";
  for (let i = 0; i <= line.length; i++) {
    if (raws.some((r) => r[1] === i)) s0 += RAW_CLOSE;
    if (colSet.has(i)) s0 += MARK;
    if (raws.some((r) => r[0] === i)) s0 += RAW_OPEN;
    if (i < line.length) s0 += line[i];
  }
  const s = addHoles(s0);
  let kIdx = 0;
  const mk = () => `#mk(${offset + cols[kIdx++]});`;
  const toks = tokens(s);
  const out: string[] = [];
  for (let ti = 0; ti < toks.length; ti++) {
    const [b, e, kind] = toks[ti];
    const text = s.slice(b, e);
    let piece: string;
    if (kind === "char" && isSp(s[b])) {
      // Space next to a marker box would show as a real space, so
      // drop it, except next to prose or after a \ line break.
      const pt = toks[Math.max(0, ti - 1)];
      if (nearKind(toks, ti, -1, ["string"]) ||
          (ti > 0 && pt[2] === "op" && s[pt[0]] === "\\") ||
          nearKind(toks, ti, 1, ["string"])) piece = " ";
      // Between two terms a typed space shows, as on paper.
      else if (visibleSpaceP(s, toks, ti)) piece = "#h(0.25em);";
      else piece = "";
    } else if (kind === "mark") {
      // A marker box before a unary sign would make it binary.
      if (unaryAfterP(s, toks, ti) || fnParenP(s, toks, ti)) {
        const m = mk();
        piece = `#math.class("opening", ${m.slice(1, -1)});`;
      } else piece = mk();
    } else if (kind === "hole") piece = "#ph;";
    else if (kind === "char" && s[b] === "*" && timesStarP(s, toks, ti)) piece = "dot";
    else if (kind === "raw") {
      const parts: string[] = [];
      let word = "";
      for (const ch of text) {
        if (ch === RAW_OPEN || ch === RAW_CLOSE) continue;
        if (ch === MARK) {
          if (word) { parts.push(rawPiece(word)); word = ""; }
          parts.push(mk());
        } else word += ch;
      }
      if (word) parts.push(rawPiece(word));
      piece = parts.join("");
    } else if (kind === "comment") {
      for (const ch of text) if (ch === MARK) mk();
      piece = "";
    } else if (kind === "string" && opts.markers) {
      // Quote marks drawn dim around the upright text; marks inside split the text into pieces.
      const closed = text.length > 1 && text[text.length - 1] === '"' && text[text.length - 2] !== "\\";
      const inner = text.slice(1, closed ? text.length - 1 : text.length);
      const parts: string[] = [];
      let cur = "";
      for (const ch of inner) {
        if (ch === MARK) { parts.push('"' + cur + '"'); cur = ""; parts.push(mk()); }
        else if (ch === HOLE) continue;
        else cur += ch;
      }
      parts.push('"' + cur + '"');
      const str = "#qm;" + parts.join("") + (closed ? "#qm;" : "");
      if (ti > 0 && toks[ti - 1][2] === "char" && "^_/".includes(s[toks[ti - 1][0]])) piece = "(" + str + ")";
      else piece = str;
    } else if (kind === "string") {
      const parts: string[] = [];
      const closed = text.length > 1 && text[text.length - 1] === '"' && text[text.length - 2] !== "\\";
      for (const ch of text) {
        if (ch === MARK) parts.push('"' + mk() + '"');
        else if (ch === HOLE) continue;
        else parts.push(ch);
      }
      const str = parts.join("") + (closed ? "" : '"');
      // x_"max": keep the pieces together as one script.
      if (ti > 0 && toks[ti - 1][2] === "char" && "^_/".includes(s[toks[ti - 1][0]])) piece = "(" + str + ")";
      else piece = str;
    } else if (kind === "op" && text === "\\") piece = "\\ ";
    else if (kind === "word" || kind === "call") piece = aliasText(text);
    else piece = text;
    out.push(piece);
  }
  const closers = closeOpenCalls(toks, s, out);
  return out.join("") + closers;
}
