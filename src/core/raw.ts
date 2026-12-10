// Letter products: xy is x times y, pii is pi i. Ported from mathed.el.

/** mathed--math-names: typst names that stay math even among prose words.
 * The first 48 entries are the Greek letters (lower and upper case). */
export const MATH_NAMES = [
  "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa",
  "lambda", "mu", "nu", "xi", "omicron", "pi", "rho", "sigma", "tau", "upsilon", "phi", "chi",
  "psi", "omega", "Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta", "Iota",
  "Kappa", "Lambda", "Mu", "Nu", "Xi", "Omicron", "Pi", "Rho", "Sigma", "Tau", "Upsilon", "Phi",
  "Chi", "Psi", "Omega", "sin", "cos", "tan", "cot", "sec", "csc", "sinh", "cosh", "tanh",
  "arcsin", "arccos", "arctan", "log", "ln", "lg", "exp", "lim", "liminf", "limsup", "sup", "inf",
  "max", "min", "det", "dim", "ker", "deg", "gcd", "lcm", "arg", "Pr", "tr", "id", "oo", "dif",
  "Dif", "nabla", "partial", "ell", "hbar", "aleph", "emptyset", "integral",
  "sum", "product", "union", "sect", "subset", "supset", "approx", "equiv", "forall", "exists",
  "sqrt", "frac", "abs", "norm", "vec", "mat", "cases", "binom", "floor", "ceil", "hat", "tilde",
  "overline", "dot", "bold", "cal", "bb", "frak", "upright", "op", "lr", "mod", "times", "div",
  "plus", "minus", "prime",
];
/** (cl-subseq mathed--math-names 0 48) */
export const GREEK_LETTERS = MATH_NAMES.slice(0, 48);

/** mathed--english-names */
export const ENGLISH_NAMES = [
  "in", "and", "or", "not", "at", "dot", "top", "star", "union", "prime", "times", "sum",
  "product", "mod", "angle", "bar", "hat", "tilde", "plus", "minus", "div", "circle",
  "square", "integral", "colon", "comma", "without", "a", "A", "I",
];

/** mathed--greek: names read whole inside a letter product, longest first. */
export const GREEK = [
  ...GREEK_LETTERS,
  "sin", "cos", "tan", "cot", "sec", "csc", "sinh", "cosh", "tanh",
  "arcsin", "arccos", "arctan", "log", "ln", "exp", "lim", "det",
  "max", "min", "sup", "inf",
]
  .map((s, i) => [s, i] as const)
  .sort((a, b) => b[0].length - a[0].length || a[1] - b[1])
  .map((x) => x[0]);

/** mathed--raw-pieces: w split into the factors it means, or null if it is no product. */
export function rawPieces(w: string): string[] | null {
  if (!/^[\p{L}0-9]+$/u.test(w)) return null;
  const out: string[] = [];
  const n = w.length;
  let i = 0;
  while (i < n) {
    const g = GREEK.find((g) => w.startsWith(g, i));
    if (g !== undefined) { out.push(g); i += g.length; continue; }
    const m = /[0-9]+/y;
    m.lastIndex = i;
    // (string-match "[[:digit:]]+" w i) searches forward; it matches here only if a digit run starts at i
    const found = /[0-9]+/g;
    found.lastIndex = i;
    const f = found.exec(w);
    if (f) {
      if (f.index === i) { out.push(f[0]); i += f[0].length; }
      else { const ch = String.fromCodePoint(w.codePointAt(i)!); out.push(ch); i += ch.length; }
    } else { const ch = String.fromCodePoint(w.codePointAt(i)!); out.push(ch); i += ch.length; }
  }
  return out;
}

/** mathed--split-word */
export function splitWord(w: string): string | null {
  const p = rawPieces(w);
  return p ? p.join(" ") : null;
}

/** mathed--raw-piece: Typst for an unknown word typed in math. */
export function rawPiece(word: string): string {
  const sp = splitWord(word);
  if (sp) return sp.replace(/  +/g, " ");
  return `#rw("${word}");`;
}
