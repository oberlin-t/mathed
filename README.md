# mathed

mathed is a math notebook where every line is typeset while you type. You write in
[typst](https://typst.app) math syntax without dollar signs, and each line turns into
a typeset formula with the caret drawn inside it. Sentences are recognised as prose,
so notes and formulas mix on the page the way they do on paper.

Try it: **https://oberlin-t.github.io/mathed/**

It runs entirely in your browser. Documents are kept in your browser's storage, and
nothing is sent to a server unless you turn on the AI features with your own key.

## What you can do

- Type `sum_n=1^N 1/n^2` and see the sum with its limits and a fraction. `/` makes a
  fraction and moves the caret into the denominator, `^` and `_` open scripts, and
  Tab moves to the next slot.
- Write `xy` for x times y, Greek letters by name (`alpha`, `pi`), and use the usual
  typst functions (`sqrt`, `binom`, `mat`, `cases`). The LaTeX habits `int`, `prod`
  and `infty` work too.
- Start a line with `> ` to make it prose with math inside, or with `>> ` for plain
  text. Lines starting with `#` are headings or typst code, so `#let` definitions
  work across the document.
- An unclosed bracket shows a dim closing bracket. Right arrow or Tab makes it real.
- Insert pictures, draw with the mouse or a pen, and use an on-screen math keyboard
  in phone mode.
- Share a document as a link: the whole document is compressed into the link, so no
  server is involved. Download it as a self-contained `.math` file with its pictures
  and drawings.
- Light and dark themes, an accent colour, zoom, and two key sets: ordinary keys, and
  home-row keys in the style of Emacs for QWERTY or Dvorak.
- Optional AI: with your own [OpenRouter](https://openrouter.ai) key, a line can be
  simplified or a question answered, and the answer is checked with SymPy running in
  the browser. Plain arithmetic is computed locally without any key.

The tutorial, under the ? button, walks through all of it with small exercises.

## Running it yourself

You need [Bun](https://bun.sh).

    bun install
    bun run dev        # http://localhost:8930
    bun run site       # builds the static site into site/

`site/` can be served from any static host, also from a subfolder. Developer notes,
the code layout and the tests are in [DEVELOPING.md](DEVELOPING.md).

## Background

mathed started as an Emacs mode. The editing logic in `src/core` is a port of that
mode to TypeScript and is tested against it line by line. Rendering uses the typst
compiler compiled to WebAssembly through [typst.ts](https://github.com/Myriad-Dreamin/typst.ts),
and the editor is built on [CodeMirror 6](https://codemirror.net).

The fonts are derived from Noto Sans and Noto Sans Math (SIL Open Font License), the
English word list comes from SCOWL, and the bundled Pyodide, SymPy and mpmath keep
their own licenses. See `licenses/NOTICE.txt`.

## License

mathed is free software, licensed under the GNU General Public License,
version 3 or any later version. See `LICENSE`. The bundled fonts and
libraries keep their own licenses, listed above.
