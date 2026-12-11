// Prose lines: English words become text, the rest inline math. Ported from mathed.el.
import { insidePair, isCatAlpha, isBlank, matchAt } from "./chars";
import { marked } from "./marked";
import { ENGLISH_NAMES, MATH_NAMES } from "./raw";
import { opts, proseMemo, state } from "./state";
import { WORD_RE, stops, tokens, validNameP } from "./tokens";

export type RunKind = "text" | "math" | "prefix";
/** (BEG END KIND) */
export type Run = [number, number, RunKind];

/** mathed--line-kind */
export function lineKind(line: string): "comment" | "heading" | "code" | "math" {
  if (/^[ \t]*\/\//.test(line)) return "comment";
  if (/^#+ /.test(line)) return "heading"; // # Title (= lines are derivations)
  if (line.startsWith("#")) return "code";
  return "math";
}

/** mathed--not-after-article */
const NOT_AFTER_ARTICLE = ["is", "are", "was", "be", "has", "have", "and", "or", "of", "to", "in", "on", "if", "then",
  "for", "with", "as", "at", "by", "but", "so", "we", "it", "not", "contains", "equals"];

/** mathed--joined-word-re: hyphenated words and contractions. */
const JOINED_WORD_RE = /(?:\p{L}{2,}(?:-\p{L}{2,}|['’]\p{L}+)+|\p{L}['’]\p{L}+)/uy;

/** mathed--english-p */
export function englishP(w: string): boolean {
  return /^\p{Lu}?\p{Ll}+$/u.test(w) && state.words.has(w.toLowerCase());
}

type ItemCls = "space" | "punct" | "inner-punct" | "math" | "text" | "cand";
type Item = [number, number, ItemCls];

/** mathed--segments: split line into runs. Returns [runs, number of prose words found].
 * forced makes every English-looking word prose. */
export function segments(line: string, forced: boolean): [Run[], number] {
  const n = line.length;
  let i = 0, depth = 0;
  const items: Item[] = [];
  // 1. Items: words, spaces, sentence punctuation, and math characters.
  while (i < n) {
    const c = line[i];
    let e: number;
    let cls: ItemCls;
    if (c === " " || c === "\t") { e = i + 1; cls = "space"; }
    else if (c === '"') {
      e = i + 1;
      while (e < n && line[e] !== '"') { if (line[e] === "\\") e++; e++; }
      e = Math.min(n, e + 1);
      cls = "math";
    } else if (",.;:!?".includes(c) && (i + 1 === n || " \t)\"".includes(line[i + 1]))) {
      e = i + 1; cls = "punct";
    } else if (isCatAlpha(c) && (matchAt(JOINED_WORD_RE, line, i) || matchAt(WORD_RE, line, i))) {
      const m = matchAt(JOINED_WORD_RE, line, i) || matchAt(WORD_RE, line, i)!;
      e = i + m[0].length;
      const w = line.slice(i, e);
      const nc = e < n ? line[e] : undefined;
      if (/['’-]/.test(w)) cls = "text";
      else if (nc !== undefined && "(^_'".includes(nc)) cls = "math";
      else if (/[0-9.]/.test(w)) cls = "math";
      // a, A and I are words only before a noun-ish word:
      // "a map", "A function", "I claim", not "a, b" or "A and B".
      else if (w === "a" || w === "A" || w === "I") {
        const mm = matchAt(/[ \t]+(\p{L}+)/u, line, e);
        if (mm && !NOT_AFTER_ARTICLE.includes(mm[1]) && !validNameP(mm[1]) && [...mm[1]].length > 1) cls = "cand";
        else cls = "math";
      } else if (ENGLISH_NAMES.includes(w)) cls = "cand";
      else if (MATH_NAMES.includes(w)) cls = "math";
      else if ([...w].length > 1 && validNameP(w) && !/^(\p{Lu})\1$/u.test(w)) cls = "cand"; // not RR, NN
      else if (validNameP(w)) cls = "math";
      else if (forced || englishP(w)) cls = "text";
      else cls = "math";
    } else {
      e = i + 1; cls = "math";
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    }
    items.push([i, e, cls === "punct" && depth > 0 ? "inner-punct" : cls]);
    i = e;
  }
  const cls = (k: number) => items[k][2];
  const setcls = (k: number, v: ItemCls) => { items[k][2] = v; };
  // nearest item's class, skipping spaces and punctuation
  const near = (k: number, dir: number): ItemCls | undefined => {
    let j = k + dir;
    let found: ItemCls | undefined;
    while (j >= 0 && j < items.length && !found) {
      if (["space", "punct", "inner-punct"].includes(cls(j))) j += dir;
      else found = cls(j);
    }
    return found;
  };
  // 2. English-looking typst names next to prose are prose.
  let again = true;
  while (again) {
    again = false;
    for (let k = 0; k < items.length; k++) {
      if (cls(k) === "cand" && (forced || near(k, -1) === "text" || near(k, 1) === "text")) { setcls(k, "text"); again = true; }
    }
  }
  // In a sentence, and/or/not are words even between two variables.
  if (items.some((it) => it[2] === "text")) {
    for (let k = 0; k < items.length; k++) {
      if (cls(k) === "cand" && ["and", "or", "not"].includes(line.slice(items[k][0], items[k][1]))) setcls(k, "text");
    }
  }
  for (let k = 0; k < items.length; k++) if (cls(k) === "cand") setcls(k, "math");
  const words = items.filter((it) => it[2] === "text").length;
  const any = items.some((it) => it[2] === "text");
  // 3. Brackets hugging prose, punctuation, and spaces take a side.
  for (let k = 0; k < items.length; k++) {
    const c = line[items[k][0]];
    if (c === "(" && k + 1 < items.length && cls(k + 1) === "text") setcls(k, "text");
    else if (c === ")" && k > 0 && (cls(k - 1) === "text" || cls(k - 1) === "punct") && near(k, -1) === "text") setcls(k, "text");
  }
  // Sentence punctuation is prose; a comma inside frac(a, b) is math unless it follows a word.
  for (let k = 0; k < items.length; k++) {
    if (cls(k) === "punct") setcls(k, any ? "text" : "math");
    else if (cls(k) === "inner-punct") setcls(k, near(k, -1) === "text" ? "text" : "math");
  }
  for (let k = 0; k < items.length; k++) {
    if (cls(k) === "space") {
      setcls(k, (k > 0 && cls(k - 1) === "text") || (k + 1 < items.length && cls(k + 1) === "text") ||
        near(k, -1) !== "math" || near(k, 1) !== "math" ? "text" : "math");
    }
  }
  // 4. Merge into runs.
  const runs: Run[] = [];
  for (const [b, e, c] of items) {
    const last = runs[runs.length - 1];
    if (last && last[2] === c) last[1] = e;
    else runs.push([b, e, c as RunKind]);
  }
  return [runs, words];
}

/** mathed--prose: runs of line if it is a prose line, else null. A forced line ("> ")
 * gets a leading (0 2 prefix) run. A strict line (">> ") gets (0 3 prefix) and one text run for
 * the rest: no math in it. */
export function prose(line: string): Run[] | null {
  const hit = proseMemo.get(line);
  if (hit !== undefined) return hit as Run[] | null;
  let res: Run[] | null;
  if (lineKind(line) !== "math") res = null;
  else if (line.startsWith(">> ")) {
    // strict: all literal text
    res = [[0, 3, "prefix"]];
    if (line.length > 3) res.push([3, line.length, "text"]);
  } else if (line.startsWith("> ")) {
    const [runs] = segments(line.slice(2), true);
    res = [[0, 2, "prefix"], ...runs.map((r) => [r[0] + 2, r[1] + 2, r[2]] as Run)];
  } else if (tokens(line).some((t) => t[2] === "comment")) res = null; // x = 1 // since x > 0
  else if (/^[ \t]*\p{Lu}[\p{L}]*[ \t]*[-=<>+*/]/u.test(line)) res = null; // Ric = 0
  else {
    const [runs, words] = segments(line, false);
    const first = runs.find((r) => !isBlank(line.slice(r[0], r[1])));
    if (words >= 2 || (first && first[2] === "text" && /^[ \t]*\p{Lu}\p{L}/u.test(line.slice(first[0], first[1])))) res = runs;
    else res = null;
  }
  proseMemo.set(line, res);
  return res;
}

/** mathed--prose-stops */
export function proseStops(line: string, runs: Run[], thin = false): number[] {
  const st = new Set<number>();
  for (const [b, e, k] of runs) {
    if (k === "text") for (let c = b; c <= e; c++) { if (!insidePair(line, c)) st.add(c); }
    else if (k === "math") for (const c of stops(line.slice(b, e), thin)) st.add(b + c);
    else if (k === "prefix") st.add(e);
  }
  return [...st].sort((a, b) => a - b);
}

/** mathed--caret-stops: columns of line where the caret may stand. */
export function caretStops(line: string, thin = false): number[] {
  const runs = prose(line);
  return runs ? proseStops(line, runs, thin) : stops(line, thin);
}

/** mathed--typst-string */
export function typstString(s: string): string {
  return '#"' + s.replace(/[\\"]/g, "\\$&") + '"';
}

// elisp compares (memq c '(?\s ?\t)) of both neighbours with eq on two separate list
// literals, so a cut falls wherever either neighbour is a space or tab.
const isWs = (c: string) => c === " " || c === "\t";

/** mathed--clusters: s cut into characters, where a combining mark, joiner, variation selector or skin-tone
 * modifier stays with the character before it (and a character after a joiner with the joiner), so no
 * marker falls inside an emoji sequence. */
export function clusters(s: string): string[] {
  const out: string[] = [];
  let zwj = false;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    const ext = c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0x1f3fb && c <= 0x1f3ff) || /^\p{M}$/u.test(ch);
    if (out.length && (ext || zwj)) out[out.length - 1] += ch; else out.push(ch);
    zwj = c === 0x200d;
  }
  return out;
}

/** mathed--prose-body: Typst markup for prose line: text as strings, math inline,
 * markers at word boundaries and at every letter of a word. */
export function proseBody(line: string, runs: Run[]): string {
  const out: string[] = [];
  let prevKind: RunKind | undefined;
  for (const [b, e, k] of runs) {
    if (k === "prefix") {
      if (opts.markers) out.push(`#pfx(${typstString(line.slice(b, e).trim()).slice(1)});`);
      // nothing after the prefix: the caret still needs a place to stand
      if (e === line.length) out.push(`#mk(${e});`);
    } else if (k === "text") {
      let cuts = [b];
      for (let j = b + 1; j < e; j++) if (isWs(line[j - 1]) || isWs(line[j])) cuts.push(j);
      cuts.push(e);
      cuts = [...new Set(cuts)];
      for (let x = 0; x < cuts.length; x++) {
        const p = cuts[x];
        const q = cuts[x + 1];
        // a math run next to this one has its own mark at the seam
        if (!((p === b && b > 0 && prevKind === "math") || (q === undefined && e < line.length))) {
          const cl = q !== undefined && !isWs(line[p]) ? clusters(line.slice(p, q)) : [];
          if (cl.length > 1) {
            let col = p;
            const cols = cl.map((c) => { const at = col; col += c.length; return at; });
            out.push(`#mkw((${cols.join(", ")},), (${cl.map((c) => typstString(c).slice(1)).join(", ")},));`);
          } else out.push(`#mk(${p});`);
        }
        if (q !== undefined) {
          // a word joiner keeps the marker on the word's row
          out.push(typstString((line[p] === " " || line[p] === "\t" ? "" : "⁠") + line.slice(p, q)));
        }
      }
    } else if (k === "math") out.push("$" + marked(line.slice(b, e), b) + "$");
    prevKind = k;
  }
  return `#context { let b = [${out.join("")}]; block(width: calc.min(measure(b).width, ${state.width}pt), b) }`;
}

/** mathed--quote-raw / mathed--prose-export are used by export only. */
