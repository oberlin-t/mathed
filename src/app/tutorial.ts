// The built-in tutorial, written in mathed itself. TEMPLATE has {{command}} placeholders that renderTutorial() replaces with
// the key chord in the user's layout, and [[text]] marks what an exercise asks you to type (shown as plain text).
import { Layout, currentLayout, label } from "./kblayout";
import type { KeymapName } from "./keymaps";

export const TEMPLATE = `# Tutorial
>> This is an ordinary document. You can type anywhere in it, and the ? button opens a fresh copy whenever you want to start over. Lines that start with two arrows like this one are plain text. Everything else is math, unless it starts with > or #.
>> The keys named below are the ones of your current keymap, which you can change under Settings, Keys. The first sections use ordinary keys. A later section shows the home-row keys, an Emacs-style alternative.

# 1. Moving
>> The arrow keys move, and Shift selects while you move. Home and End go to the start and end of the line. Ctrl and an arrow key move by word, and Ctrl+Home and Ctrl+End go to the top and bottom of the document. Ctrl+Z undoes and Ctrl+Shift+Z redoes. Ctrl+Backspace deletes the word before the caret.
>> Exercise: put the caret on the line below, go to its end with End, then walk back one word at a time with Ctrl and the left arrow.
alpha + beta = gamma

# 2. Typing math
>> Every plain line is typst math and is typeset while you type. Two letters side by side are a product: type [[xy]] and you get x times y. A star gives a times dot.
xy
>> Type / for a fraction. The caret jumps into the denominator. Tab or the right arrow gets you out of it.
1/2
>> ^ opens a superscript and _ a subscript. Names such as sum, integral and lim take their limits the same way.
x^2 + a_n
sum_n=1^N a_n
>> Greek letters are written by name: alpha, beta, pi, Omega. Functions too: binom(n, k) and sqrt(x).
binom(n, k) = n!/(k!(n-k)!)
sqrt(x^2 + 1)
>> Exercise: on the empty line below, type [[sum_n=1^N 1/n^2]] and then [[sqrt(alpha)]] on the next one.


# 3. Prose and strings
>> A line that starts with > and a space is prose. The words stay words, and whatever looks like math is typeset inside the sentence.
> The terms a_n tend to 0 when n grows, because abs(a_n) <= 1/n.
>> Two arrows and a space make strict text: nothing in the line is read as math. That is how the lines of this tutorial are written. Inside a math line, put words in quotes to get upright text.
"for all" x in A
>> Exercise: type [[> Hence x = 1.]] as a prose line, and [[>> x^2 stays text]] as a strict one.


# 4. Headings, comments and #let
>> A line that starts with # and a space is a heading, like the ones in this tutorial. A line that starts with // is a comment, shown in grey. The command comment-line turns the current line, or every selected line, into a comment and back. Run it by name from the command palette, {{palette}}.
// this line is a comment
>> A line that starts with #let defines a name for the whole document. The name can then be used in any math line.
#let fhat = $hat(f)$
fhat(n) = 1/(2pi)

# 5. Commands after the prefix
>> {{prefix}} is a prefix: press it, let go, and press one more key. {{raw-line}} shows the typst source of the current line, so you can edit it directly. {{palette}} runs any command by name, and {{help}} lists every key.
>> AI: {{simplify}} simplifies the selection, or the part of the line before a trailing =, or the whole line. Plain arithmetic is done in your browser with no key. Anything else is sent to a model on OpenRouter with your own key, which you enter under Settings. {{ai-ask}} asks for something else, such as factoring. The answer appears under the line, and then {{ai-below}} puts it below, {{ai-here}} at the caret, {{ai-replace}} over the selection and {{ai-copy}} on the clipboard. {{ai-cancel}} or Esc dismisses it.
>> Exercise: type [[(3+4)*5=]] on the line below and press {{simplify}}.


# 6. Pictures
>> The File menu has Insert picture. You can also paste a picture or drop a file into the text. It goes on its own line, and a click on it shows the line as text. Pictures stay in this browser, and they travel with Download .math and Share. Dropping a .math or text file opens it as a new document.

# 7. Drawing
>> Drawing is off until you turn it on. Exercise: click the Draw button in the bar now, or press {{draw-toggle}}. Then dragging the mouse draws, and a click still puts the caret down. With Draw off, dragging selects text. Strokes belong to the line they start on and move with it. A pen always draws.
>> The Eraser button, or {{erase-toggle}}, removes whole strokes you drag across, and so does holding Shift while you drag. Undo takes the last stroke away. Strokes are saved with the document.
>> Exercise: draw a box around the line below.
alpha^2 + beta^2 = gamma^2

# 8. Documents, sharing and files
>> Documents keeps several documents in this browser. Share makes a link that contains the whole document, strokes and pictures included; nothing is uploaded. The File menu downloads a .math file, which is plain text that Emacs can read too, and opens one again.

# 9. Phone and tablet
>> Phone mode, in the View menu, replaces the system keyboard with a math keyboard: letters, symbols and Greek, with long press for variants. Its Ink key lets a finger draw; with it off, a finger scrolls. A stylus always draws.

# 10. Home-row keys
>> The home-row keys are an alternative keymap in which every move is a Ctrl or Alt chord on the home row, so your hands never leave it. It is the same set of physical keys on QWERTY and on Dvorak; this tutorial names them for your keyboard layout (Settings, Keyboard layout, changes how they are named).
>> Exercise: switch to them now. Press {{plain:prefix}} and then h, or open the command palette and run keys-home, or choose home row under Settings, Keys.
>> After the switch: {{home:left}} left, {{home:down}} down, {{home:up}} up and {{home:right}} right (add Shift to select). {{home:word-left}} and {{home:word-right}} move by word, {{home:page-down}} and {{home:page-up}} by page, {{home:buffer-start}} and {{home:buffer-end}} go to the top and bottom, {{home:line-start}} and {{home:line-end}} to the ends of the line. {{home:undo}} undoes and {{home:redo}} redoes. {{home:kill-line}} deletes the whole line, and Ctrl+Backspace deletes the word before the caret.
>> Focus mode. Browsers keep a few chords for themselves (Ctrl+T, N, W). Focus mode, F11 or {{home:focus-mode}}, goes fullscreen and takes over every key, so all the home-row chords reach the editor. Without it, Alt+Shift with the down and up keys also moves down and up, for the two chords the browser may keep.
>> To go back to the plain keys press {{home:keys-plain}}, or choose plain under Settings, Keys.

# 11. Settings
>> The gear opens Settings: your OpenRouter key, the model, the theme (dark, light or follow the system), the keyboard layout, and the Keys choice (plain, home row or vim).
>> {{tutorial}} opens a fresh copy of this tutorial. That is all. Delete this document whenever you like.
`;

/** TEMPLATE with the keys of LAYOUT filled in. {{cmd}} is the chord in the keymap MAP (the user's), or the other one when
 * MAP has none; {{home:cmd}} is always the home-row chord. */
export function renderTutorial(layout: Layout = currentLayout(), map: KeymapName = "plain"): string {
  const other: KeymapName = map === "home" ? "plain" : "home";
  return TEMPLATE
    .replace(/\{\{(?:(home|plain):)?([\w-]+)\}\}/g, (_, h, c) => {
      const l = h ? label(c, h as KeymapName, layout) : label(c, map, layout) || label(c, other, layout);
      return l || "(unbound: " + c + ")";
    })
    .replace(/\[\[(.*?)\]\]/g, (_, t) => t);
}

/** What each exercise asks you to type, from the template. */
export const exercises = (): string[] => [...TEMPLATE.matchAll(/\[\[(.*?)\]\]/g)].map((m) => m[1]);
/** Every command a template placeholder names. */
export const placeholders = (): string[] => [...new Set([...TEMPLATE.matchAll(/\{\{(?:(?:home|plain):)?([\w-]+)\}\}/g)].map((m) => m[1]))];
