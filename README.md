# mathed

mathed is a math notebook. It typesets every line while you type. You write in
[typst](https://typst.app) math syntax without dollar signs, and each line turns into
a typeset formula with the caret drawn inside it. mathed treats sentences as prose, so
notes and formulas mix on the page like they do on paper.

Try it: **https://oberlin-t.github.io/mathed/**

mathed runs entirely in your browser. Your browser stores your documents. mathed sends
nothing to a server, unless you turn on the AI features with your own key.

## What you can do

- Type `sum_n=1^N 1/n^2` to get the sum with its limits and a fraction. Type `/` to make
  a fraction and put the caret in the denominator. Type `^` or `_` to open a script. Press
  Tab to go to the next slot.
- Write `xy` for x times y and Greek letters by name (`alpha`, `pi`). The usual typst
  functions work (`sqrt`, `binom`, `mat`, `cases`). So do the LaTeX names `int`, `prod`
  and `infty`.
- Start a line with `> ` to make prose with math inside it. Start a line with `>> ` to make
  plain text. A line that starts with `#` is a heading or typst code, so `#let` definitions
  work across the document.
- An unclosed bracket shows a dim closing bracket. Press Right arrow or Tab to make it real.
- Insert pictures and draw with the mouse or a pen. In phone mode, an on-screen math
  keyboard replaces the system keyboard.
- Share a document as a link. The link contains the whole compressed document, so no
  server is involved. You can also download a self-contained `.math` file that includes
  the pictures and drawings.
- Choose a light or dark theme, an accent colour and a zoom level. There are two sets of
  keys: ordinary keys, and Emacs-style home-row keys for QWERTY or Dvorak.
- Optional AI: with your own [OpenRouter](https://openrouter.ai) key, you can simplify a
  line or ask a question. SymPy checks the answer in your browser. mathed computes plain
  arithmetic locally, without a key.

The first document you see has a tutorial below the first examples. The tutorial has
small exercises that cover all of these features. The ? button jumps to it.

## Running it yourself

You need [Bun](https://bun.sh).

    bun install
    bun run dev        # http://localhost:8930
    bun run site       # builds the static site into site/

You can serve `site/` from any static host, including a subfolder. For developer notes,
the code layout and the tests, see [DEVELOPING.md](DEVELOPING.md).

## Background

mathed started as an Emacs mode. The editing logic in `src/core` is a port of that
mode to TypeScript. Tests compare it with the Emacs mode line by line. The typst compiler,
compiled to WebAssembly through [typst.ts](https://github.com/Myriad-Dreamin/typst.ts),
draws the formulas. The editor uses [CodeMirror 6](https://codemirror.net).

The fonts come from Noto Sans and Noto Sans Math (SIL Open Font License). The English
word list comes from SCOWL. The bundled Pyodide, SymPy and mpmath keep their own
licenses. See `licenses/NOTICE.txt`.

## License

mathed is free software, licensed under the GNU General Public License,
version 3 or any later version. See `LICENSE`. The bundled fonts and
libraries keep their own licenses, listed above.
