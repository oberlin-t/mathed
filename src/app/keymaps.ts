// Keymaps as data: key name -> command name. The command implementations live in editor.ts (they need the
// view); this file only has the names, the descriptions and the tables, so it can also feed the help panel.
//
// Key names follow Emacs: C- ctrl, M- alt, S- shift (in that order), then the key as the browser reports it
// (lower case letters, "ArrowLeft", "Backspace", "F11", ...). Shift is only written for letters and named keys.

export type KeymapName = "home" | "plain" | "vim";

export type Keymap = {
  keys: Record<string, string>;     // top-level keys
  leader: Record<string, string>;   // keys after the prefix
  prefix: string | null;            // the prefix key, or null
};

/** Every command: a short description (used by the palette and the help panel). */
export const COMMANDS: Record<string, string> = {
  "left": "move left by caret stop",
  "right": "move right by caret stop",
  "down": "move down by what is on screen",
  "up": "move up by what is on screen",
  "select-left": "extend selection left",
  "select-right": "extend selection right",
  "select-down": "extend selection down",
  "select-up": "extend selection up",
  "word-left": "move back one word",
  "word-right": "move forward one word",
  "page-down": "move down one page",
  "page-up": "move up one page",
  "line-start": "go to the start of the line",
  "line-end": "go to the end of the line",
  "buffer-start": "go to the start of the document",
  "buffer-end": "go to the end of the document",
  "undo": "undo",
  "redo": "redo",
  "kill-word-backward": "delete the word before the caret (source text)",
  "kill-line": "delete the whole line (source text)",
  "search": "search forward (Enter finds the next match, Esc leaves)",
  "zoom-in": "zoom in",
  "zoom-out": "zoom out",
  "zoom-reset": "zoom back to 100%",
  "copy": "copy the selection",
  "cut": "cut the selection",
  "paste": "paste",
  "save": "export the document as a .math file",
  "open": "import a .math file",
  "goto-line": "go to a line number",
  "comment-line": "turn a // comment on or off for the line or the selected lines",
  "raw-line": "show the source of the current line",
  "simplify": "AI: simplify the selection, the part before a trailing =, or the line. It needs an OpenRouter key, except for plain arithmetic",
  "ai-ask": "AI: do something else with the selection, such as factor it or solve for x",
  "ai-here": "AI result: insert at the caret",
  "ai-below": "AI result: insert below the line",
  "ai-replace": "AI result: replace the selection",
  "ai-copy": "AI result: copy to the clipboard",
  "ai-cancel": "cancel the AI request or dismiss its result (Esc does the same)",
  "settings": "open Settings (OpenRouter key, model, theme)",
  "insert-image": "insert a picture from a file (you can also paste or drop one)",
  "help": "show the list of keys",
  "palette": "run a command by name",
  "focus-mode": "fullscreen with keyboard lock, so the editor gets Ctrl+T, N and W",
  "draw-toggle": "turn freehand drawing on or off (on: dragging draws. off: dragging selects)",
  "erase-toggle": "turn the eraser on or off (it removes whole strokes, and Shift while dragging does the same)",
  "tutorial": "go to the tutorial",
  "keys-home": "switch to the home-row keys (Emacs style, on the home row)",
  "keys-plain": "switch to the plain keys (arrows and Ctrl+Z)",
  "keys-vim": "switch to vim keys",
  "select-word-left": "extend selection one word left",
  "select-word-right": "extend selection one word right",
  "prefix": "start the C-e prefix",
};

// The home-row keymap is positional: key names are KeyboardEvent.code values (KeyJ, Semicolon, ...), so the same physical
// keys work on QWERTY and on Dvorak. The comments give the Dvorak letter.
// Alt fallbacks for the keys that browsers keep for themselves (C-t and C-n on Dvorak): Alt+Shift, because plain Alt-t
// and Alt-n are page down and page up. A few names stay character based (C-= C-+ C-- C-0, zoom).
export const home: Keymap = {
  prefix: "C-KeyD",                                  // C-e
  keys: {
    "C-KeyJ": "left", "C-KeyK": "down", "C-KeyL": "up", "C-Semicolon": "right",              // C-h C-t C-n C-s
    "C-S-KeyJ": "select-left", "C-S-KeyK": "select-down", "C-S-KeyL": "select-up", "C-S-Semicolon": "select-right",
    "M-S-KeyK": "down", "M-S-KeyL": "up",                                                     // M-S-t M-S-n
    "M-KeyJ": "word-left", "M-Semicolon": "word-right",                                       // M-h M-s
    "M-KeyK": "page-down", "M-KeyL": "page-up",                                               // M-t M-n
    "C-KeyA": "line-start", "M-KeyA": "buffer-start", "M-KeyW": "buffer-end",                 // C-a M-a M-,
    "C-Slash": "undo", "C-S-Slash": "redo",                                                   // C-z, C-S-z (the key right of the period on Dvorak)
    "C-Backspace": "kill-word-backward",
    "C-KeyY": "search", "C-KeyH": "kill-line",                                                // C-f C-d
    "C-=": "zoom-in", "C-+": "zoom-in", "C--": "zoom-out", "C-0": "zoom-reset",
    "C-S-KeyI": "copy", "C-S-KeyB": "cut", "C-S-Period": "paste",                             // C-S-c C-S-x C-S-v
    "F11": "focus-mode", "C-KeyU": "ai-cancel",                                               // C-g
    "C-KeyD": "prefix",                                                                       // C-e
  },
  // After C-e. A bare letter is accepted for the Ctrl chords the browser keeps (C-e t = C-e C-t).
  leader: {
    "C-KeyD": "line-end",                                                                     // C-e
    "C-Semicolon": "save", "C-KeyY": "open", "C-KeyP": "goto-line", "C-KeyI": "comment-line", "C-KeyB": "palette", // C-s C-f C-l C-c C-x
    "C-KeyK": "raw-line", "KeyK": "raw-line",                                                 // C-t, t
    "C-KeyA": "simplify", "KeyA": "simplify", "C-KeyX": "ai-ask",                             // C-a, a, C-q
    "Enter": "ai-below", "KeyG": "ai-here", "KeyO": "ai-replace", "Comma": "ai-copy", "C-KeyU": "ai-cancel", // RET, i, r, w, C-g
    "?": "help", "C-KeyJ": "help",                                                            // ?, C-h
    "KeyY": "focus-mode",                                                                     // f
    "KeyH": "draw-toggle", "C-KeyH": "draw-toggle", "KeyD": "erase-toggle",                  // d, C-d, e
    "S-KeyK": "tutorial",                                                                     // T
    "KeyR": "keys-plain",                                                                     // p: back to the plain keys
  },
};

export const plain: Keymap = {
  prefix: "C-e",
  keys: {
    "M-t": "raw-line", "F11": "focus-mode", "C-e": "prefix",
    // words, not the characters CodeMirror would step over inside a picture
    "C-ArrowLeft": "word-left", "C-ArrowRight": "word-right", "C-S-ArrowLeft": "select-word-left", "C-S-ArrowRight": "select-word-right",
    "C-Backspace": "kill-word-backward", "C-Home": "buffer-start", "C-End": "buffer-end",
    "C-z": "undo", "C-S-z": "redo", "C-y": "redo",
  },
  leader: {
    "h": "keys-home", "C-x": "palette", "x": "palette",
    "C-t": "raw-line", "t": "raw-line", "C-a": "simplify", "a": "simplify", "C-q": "ai-ask",
    "Enter": "ai-below", "i": "ai-here", "r": "ai-replace", "w": "ai-copy", "C-g": "ai-cancel",
    "?": "help", "f": "focus-mode", "d": "draw-toggle", "e": "erase-toggle", "S-t": "tutorial",
  },
};

// vim mode keeps the plain prefix and extras; the vim extension does the rest (it has its own Ctrl keys, so no Ctrl-Z here).
export const vimKeys: Keymap = { prefix: plain.prefix, keys: { "M-t": "raw-line", "F11": "focus-mode", "C-e": "prefix" }, leader: plain.leader };

export const KEYMAPS: Record<KeymapName, Keymap> = { home, plain, vim: vimKeys };

/** The Emacs-style name of a keyboard event by character, or null for a bare modifier. */
export function keyName(e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }): string | null {
  let k = e.key;
  if (k === "Control" || k === "Alt" || k === "Shift" || k === "Meta" || k === "AltGraph") return null;
  let shift = e.shiftKey;
  if (k.length === 1) {
    if (k.toLowerCase() !== k.toUpperCase()) { k = k.toLowerCase(); } // letters: shift is written as S-
    else shift = false;                                                // punctuation: the shifted character is the key
  }
  return (e.ctrlKey ? "C-" : "") + (e.altKey ? "M-" : "") + (shift ? "S-" : "") + k;
}

/** Codes of the keys whose meaning depends on the layout (the letters and the punctuation next to them). */
export const POSITIONAL = /^(Key[A-Z]|Semicolon|Comma|Period|Slash|Quote|BracketLeft|BracketRight|Minus|Equal|Backslash|Backquote)$/;

/** Names to look up in a keymap, best first: by physical key (C-KeyJ), then by character (C-j). The physical name is
 * only offered with Ctrl or Alt held (or always, for the key after a prefix), so typing is never positional. */
export function keyNames(e: { key: string; code?: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }, always = false): string[] {
  const ch = keyName(e);
  if (ch === null) return [];
  const out: string[] = [];
  if (e.code && POSITIONAL.test(e.code) && (always || e.ctrlKey || e.altKey || e.metaKey))
    out.push((e.ctrlKey ? "C-" : "") + (e.altKey ? "M-" : "") + (e.shiftKey ? "S-" : "") + e.code);
  out.push(ch);
  return out;
}

/** Keys that the browser keeps for itself unless the keyboard is locked (Chromium focus mode). */
export const BROWSER_RESERVED = ["C-t", "C-n", "C-w", "C-S-t", "C-S-n", "C-S-w"];

