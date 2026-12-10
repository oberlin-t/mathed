// Module state standing in for elisp's global and buffer-local variables.
// The core is pure TypeScript with no DOM; the app fills these in.

export const state = {
  /** mathed--names: typst names valid in math (names.json, plus a few extras). */
  names: new Set<string>(),
  /** mathed--user-names: names bound by #let lines in the buffer. */
  userNames: [] as string[],
  /** mathed--words: common English words (mathed-words.txt). */
  words: new Set<string>(),
  /** mathed--width: width in pt that prose lines wrap at. */
  width: 400,
  /** mathed-pair-brackets */
  pairBrackets: false,
};

/** Options of the elisp defcustoms that reach the typst source (mathed-size, -fg, -dim-color, -show-markers, -ghost-brackets). */
export const opts = {
  size: 12,
  fg: "#ebdbb2",
  dim: "#928374",
  /** mathed-show-markers: draw the > / >> prefix and the quote marks of strings dim. Part of the render cache key. */
  markers: true,
  /** mathed-ghost-brackets: unclosed brackets show a dim ghost closer (and size to their content). Part of the render cache key. */
  ghosts: true,
};

/** mathed--prose-memo: line -> segments, cleared when #let lines change. */
export let proseMemo = new Map<string, unknown>();
export function clearProseMemo() { proseMemo = new Map(); }

/** mathed--load-names: names come from names.json (made once with the typst CLI). */
export function loadNames(list: string[]) {
  state.names = new Set([...list, "h", "text", "box", "sym", "math", "upright"]);
}

/** mathed--english-p reads mathed-words.txt; here the text is passed in. */
export function loadWords(text: string) {
  state.words = new Set(text.split("\n").filter((x) => x.length > 0));
}

/** Bind #let names (mathed--lets sets mathed--user-names and clears the prose memo). */
export function setUserNames(names: string[]) {
  const same = names.length === state.userNames.length && names.every((n, i) => n === state.userNames[i]);
  state.userNames = names;
  if (!same) clearProseMemo();
}
