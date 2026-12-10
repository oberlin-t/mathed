// Character helpers standing in for elisp's regexps character classes and
// get-char-code-property. Strings are UTF-16; positions are code-unit indices
// (the Emacs original counts code points; they agree on the BMP).

export const MARK = "";      // mathed--mark
export const HOLE = "";      // mathed--hole
export const RAW_OPEN = "";  // mathed--raw-open
export const RAW_CLOSE = ""; // mathed--raw-close

const reAlpha = /^\p{L}$/u;
const reAlnum = /^[\p{L}\p{Nd}]$/u;
const reCatAlpha = /^(?:\p{Lu}|\p{Ll}|\p{Lt}|\p{Lm}|\p{Lo})$/u; // Lu Ll Lt Lm Lo
const reCatLetNum = /^(?:\p{Lu}|\p{Ll}|\p{Lt}|\p{Lo}|\p{Nd})$/u; // Lu Ll Lt Lo Nd
const reWordCh = /^[\p{L}\p{N}\p{M}]$/u; // word constituents of the buffer syntax table

/** (memq (get-char-code-property c 'general-category) '(Lu Ll Lt Lm Lo)) */
export const isCatAlpha = (c: string | undefined) => !!c && reCatAlpha.test(c);
/** (memq ... '(Lu Ll Lt Lo Nd)) */
export const isCatLetterOrDigit = (c: string | undefined) => !!c && reCatLetNum.test(c);
/** [[:alpha:]] */
export const isAlpha = (c: string | undefined) => !!c && reAlpha.test(c);
/** [[:alnum:]] */
export const isAlnum = (c: string | undefined) => !!c && reAlnum.test(c);
export const isDigit = (c: string | undefined) => !!c && c >= "0" && c <= "9";
/** word syntax in mathed--syntax-table */
export const isWordCh = (c: string | undefined) => !!c && reWordCh.test(c);
export const isSpaceTab = (c: string | undefined) => c === " " || c === "\t";

/** string-trim: whitespace is [ \t\n\r]. */
export const trim = (s: string) => s.replace(/^[ \t\n\r]+|[ \t\n\r]+$/g, "");
export const trimLeft = (s: string) => s.replace(/^[ \t\n\r]+/, "");
export const isBlank = (s: string) => /^[ \t\n\r]*$/.test(s);

export const OPENERS = "([{";
export const CLOSERS = ")]}";
/** mathed--pairs */
export const PAIRS: Record<string, string> = { "(": ")", "[": "]", "{": "}", '"': '"' };

/** Sticky regexp match at index i. */
export function matchAt(re: RegExp, s: string, i: number): RegExpExecArray | null {
  const r = new RegExp(re.source, (re.flags.replace("y", "")) + "y");
  r.lastIndex = i;
  return r.exec(s);
}

/** A UTF-16 low (trailing) surrogate. Positions in the core are UTF-16 columns, and an astral
 * character (emoji, 𝔽) is two of them that must never be split by an edit or a caret stop. */
export const isLowSurrogate = (c: string | undefined) => !!c && c.length === 1 && c >= "\uDC00" && c <= "\uDFFF";
export const isHighSurrogate = (c: string | undefined) => !!c && c.length === 1 && c >= "\uD800" && c <= "\uDBFF";
/** The column c is inside a surrogate pair (between its two halves). */
export const insidePair = (s: string, c: number) => c > 0 && c < s.length && isLowSurrogate(s[c]) && isHighSurrogate(s[c - 1]);
