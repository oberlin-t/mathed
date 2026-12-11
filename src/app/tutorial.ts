// The built-in tutorial, written in mathed itself. TEMPLATE has {{command}} placeholders that renderTutorial() replaces with
// the key chord in the user's layout, and [[text]] marks what an exercise asks you to type (shown as plain text).
import { Layout, currentLayout, label } from "./kblayout";
import type { KeymapName } from "./keymaps";
import { SHOWCASE } from "./welcome";

export const TUTORIAL_HEADING = "# Tutorial";

export const TEMPLATE = `# Tutorial
>> This part of the document teaches mathed with small exercises. You can type anywhere in it. Lines that start with two arrows, like this one, are plain text. Every other line is math, unless it starts with > or #.
>> The key names below are for your current keys. You can change them in Settings, under Keys. The first sections use ordinary keys. A later section teaches the home-row keys, which work like Emacs.
>> The ? button and the Tutorial item in the File menu jump back to this heading.

# 1. Moving
>> The arrow keys move the caret. Hold Shift to select while you move. Home and End go to the start and end of the line. Ctrl with an arrow key moves by word. Ctrl+Home and Ctrl+End go to the top and bottom of the document.
>> Ctrl+Z undoes and Ctrl+Shift+Z redoes. Ctrl+Backspace deletes the word before the caret.
>> Exercise: put the caret on the line below. Press End, then press Ctrl and the left arrow to go back one word at a time.
alpha + beta = gamma

# 2. Typing math
>> Every plain line is typst math. mathed typesets it while you type. Two letters side by side are a product. Type [[xy]] to get x times y. A star gives a times dot.
xy
>> Type / to make a fraction. The caret jumps into the denominator. To leave it, press Tab or the right arrow.
1/2
>> Type ^ to open a superscript and _ to open a subscript. Names such as sum, integral and lim take their limits the same way.
x^2 + a_n
sum_n=1^N a_n
>> Write Greek letters by name: alpha, beta, pi, Omega. Functions work too, for example binom(n, k) and sqrt(x).
binom(n, k) = n!/(k!(n-k)!)
sqrt(x^2 + 1)
>> Exercise: on the empty line below, type [[sum_n=1^N 1/n^2]]. On the next line, type [[sqrt(alpha)]].


# 3. Prose and strings
>> A line that starts with > and a space is prose. The words stay words. Anything that looks like math is typeset inside the sentence.
> The terms a_n tend to 0 when n grows, because abs(a_n) <= 1/n.
>> Two arrows and a space make strict text. mathed does not read any of it as math. The lines of this tutorial are strict text. In a math line, put words in quotes to get upright text.
"for all" x in A
>> Exercise: type [[> Hence x = 1.]] to make a prose line. Then type [[>> x^2 stays text]] to make a strict line.


# 4. Headings, comments and #let
>> A line that starts with # and a space is a heading, like the headings in this tutorial. A line that starts with // is a comment, shown in grey.
>> The command comment-line turns the current line, or all selected lines, into a comment, and back again. To run it, open the command palette with {{palette}} and type its name.
// this line is a comment
>> A line that starts with #let defines a name for the whole document. You can use the name in any math line.
#let fhat = $hat(f)$
fhat(n) = 1/(2pi)

# 5. Commands after the prefix
>> {{prefix}} is the prefix. Press it, let go, and press one more key. {{raw-line}} shows the typst source of the current line, so you can edit it. {{palette}} runs any command by name. {{help}} lists every key.
>> The AI commands use a model on OpenRouter. {{simplify}} simplifies the selection, or the part of the line before a trailing =, or the whole line. mathed does plain arithmetic in your browser, with no key. For anything else, it sends the text to the model. You enter your own key in Settings.
>> {{ai-ask}} asks the model for something else, such as factoring. The answer appears under the line. Then press {{ai-below}} to put it below the line, {{ai-here}} to put it at the caret, {{ai-replace}} to replace the selection, or {{ai-copy}} to copy it. {{ai-cancel}} or Esc dismisses the answer.
>> Exercise: on the line below, type [[(3+4)*5=]] and press {{simplify}}.


# 6. Pictures
>> To insert a picture, choose Insert picture in the File menu. You can also paste a picture or drop a file into the text. The picture goes on its own line. To see the line as text, click the picture.
>> Pictures stay in this browser. Download .math and Share include them. If you drop a .math or text file, mathed opens it as a new document.

# 7. Drawing
>> Drawing is off at first. To turn it on, click the Draw button in the bar, or press {{draw-toggle}}. Then you draw when you drag the mouse. A click still puts the caret down. With Draw off, dragging selects text. A pen always draws.
>> A stroke belongs to the line where it starts and moves with that line. mathed saves strokes with the document.
>> The Eraser button, or {{erase-toggle}}, removes the whole strokes that you drag across. Holding Shift while you drag does the same. Undo removes the last stroke.
>> Exercise: turn Draw on and draw a box around the line below.
alpha^2 + beta^2 = gamma^2

# 8. Documents, sharing and files
>> The Documents button keeps several documents in this browser. Share makes a link that contains the whole document, with its strokes and pictures. mathed uploads nothing.
>> The File menu downloads a .math file. A .math file is plain text, and Emacs can read it too. The File menu also opens such a file.

# 9. Phone and tablet
>> Phone mode is in the View menu. It replaces the system keyboard with a keyboard that has two main layouts.
>> The abc layout is for prose. It has the letters, a ^ key and a _ key. The math pad is for math. It has a number pad with the operators, and keys for x, y, x squared, powers, subscripts, fractions, roots, brackets, absolute value, pi and the comparison signs. The f(x) key opens functions and templates such as sin, sum, integral, limit and binomial. The math pad also has arrows, Tab, Backspace and Enter.
>> The keyboard picks a layout for you. When the caret is on a prose line, it shows abc. When the caret is on a math line, it shows the math pad. Type "> " on an empty line and the keyboard switches to abc. If you choose a layout yourself, it stays until the caret moves to a line of the other kind. The abc key, the 123 key and the Greek key change the layout by hand.
>> On a tablet, abc and the math pad show side by side. Long-press a key for variants.
>> The Ink key lets a finger draw. With Ink off, a finger scrolls. A stylus always draws.

# 10. Home-row keys
>> The home-row keys are a second set of keys. Every move is a Ctrl or Alt chord on the home row, so your hands stay in place. The physical keys are the same on QWERTY and on Dvorak. This tutorial names them for your keyboard layout. To change the layout, use Settings, Keyboard layout.
>> Exercise: switch to the home-row keys now. Press {{plain:prefix}} and then h. Or run keys-home from the command palette. Or choose home row in Settings, under Keys.
>> After the switch, {{home:left}} moves left, {{home:down}} moves down, {{home:up}} moves up and {{home:right}} moves right. Add Shift to select.
>> {{home:word-left}} and {{home:word-right}} move by word. {{home:page-down}} and {{home:page-up}} move by page. {{home:buffer-start}} and {{home:buffer-end}} go to the top and bottom of the document. {{home:line-start}} and {{home:line-end}} go to the ends of the line.
>> {{home:undo}} undoes and {{home:redo}} redoes. {{home:kill-line}} deletes the whole line. Ctrl+Backspace deletes the word before the caret.
>> To go back to the plain keys, press {{home:keys-plain}}, or choose plain in Settings, under Keys.

# 11. Keys that the browser keeps
>> Browsers keep some Ctrl shortcuts for themselves: Ctrl+T (new tab), Ctrl+N (new window), Ctrl+W (close tab) and their Shift versions. A web page cannot take them.
>> The home-row keys for left, down, up and right are the keys under j, k, l and ; on QWERTY. On QWERTY, these keys work in every browser.
>> On Dvorak, the same keys are h, t, n and s. Then down and up are Ctrl+T and Ctrl+N, which clash with the browser shortcuts.
>> Chrome, Edge and Brave have a fix. In focus mode, mathed locks the keyboard and gets every key. To start focus mode, choose Focus mode in the View menu, or press {{home:focus-mode}}. To leave, hold Esc.
>> Firefox and Safari cannot lock the keyboard. On Dvorak in these browsers, the browser keeps Ctrl+T and Ctrl+N. Use Alt+Shift with the down and up keys instead.

# 12. Settings
>> The gear button opens Settings. There you can enter your OpenRouter key and choose the model, the theme (dark, light or system), the keyboard layout and the keys (plain, home row or vim).
>> That is the end of the tutorial. This document is yours, so you can edit or delete any part of it.
`;

/** TEMPLATE with the keys of LAYOUT filled in. {{cmd}} is the chord in the keymap MAP (the user's), or the other one when
 * MAP has none; {{home:cmd}} is always the home-row chord. */
export function fill(template: string, layout: Layout = currentLayout(), map: KeymapName = "plain"): string {
  const other: KeymapName = map === "home" ? "plain" : "home";
  return template
    .replace(/\{\{(?:(home|plain):)?([\w-]+)\}\}/g, (_, h, c) => {
      const l = h ? label(c, h as KeymapName, layout) : label(c, map, layout) || label(c, other, layout);
      return l || "(unbound: " + c + ")";
    })
    .replace(/\[\[(.*?)\]\]/g, (_, t) => t);
}
/** The tutorial part alone. */
export const renderTutorial = (layout: Layout = currentLayout(), map: KeymapName = "plain") => fill(TEMPLATE, layout, map);
/** The whole first document: the short welcome showcase, then the tutorial. */
export const renderWelcome = (layout: Layout = currentLayout(), map: KeymapName = "plain") => fill(SHOWCASE + TEMPLATE, layout, map);

/** What each exercise asks you to type, from the template. */
export const exercises = (): string[] => [...(SHOWCASE + TEMPLATE).matchAll(/\[\[(.*?)\]\]/g)].map((m) => m[1]);
/** Every command a template placeholder names. */
export const placeholders = (): string[] => [...new Set([...(SHOWCASE + TEMPLATE).matchAll(/\{\{(?:(?:home|plain):)?([\w-]+)\}\}/g)].map((m) => m[1]))];
