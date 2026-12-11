# mathed web: developer notes

A proof of concept of the Emacs `mathed` editor in the browser. Every line of a `.math` file is typst math (no `$`),
shown as a typeset picture with the caret drawn into it. The point of the POC is to feel how fast typing is in a
browser and to have something to show and later collaborate in.

## Run

    cd mathed
    bun install        # once
    bun run dev        # builds dist/ and serves http://localhost:8930

Other commands: `bun run build` (bundle only), `bun run site` (the publishable `site/` folder), `bun test` (conformance test against mathed.el), `bun run dump`
(regenerate the Emacs fixtures, needs emacs), `bun run names` (regenerate `public/names.json`, needs the typst CLI).
Static-site test: `bun run site && nice -n 19 node tools/share-test.mjs` (serves site/ at /mathed/ on port 8932 with tools/serve-site.ts).
Layout test (markers toggle, picture/text alignment, zoom): `nice -n 19 node tools/layout-test.mjs` (port 8935).
Key test: `nice -n 19 node tools/keys-test.mjs` (headless Chromium, starts its own server on port 8931, leaves 8930 alone; presses chords by
physical key on a Dvorak typist's keyboard through `tools/dv.mjs`, which sends CDP key events with `code` and `key` apart).
Port 8936: `tools/keymap-layout-test.mjs` (positional bindings on both layouts, labels, Alt moves, reserved hint, detection),
`tools/tutorial-test.mjs`, `tools/draw-test.mjs`, `tools/ghost-test.mjs` (they share `tools/lib.mjs`).
Headless checks: `node tools/shot.mjs out.png`, `node tools/typing.mjs` (latency), `node tools/browser-conformance.mjs`
(types the corpus into the real browser editor and compares with mathed.el). They need the dev server running and
use Chromium headless through playwright-core.

## Layout

    src/core/      mathed.el ported to pure TypeScript (no DOM). Same names in camelCase, each function names its elisp origin.
      tokens.ts      mathed--tokens, --stops, --mark-cols, --script-depth
                     --stops keeps one stop of the pair around a space that typst draws as nothing (`x| = y`, `f(a, |b)`:
                     against the term before when an operator follows, else against what follows), so no two stops
                     render at one place. --aliases: LaTeX-habit names typst lacks in math (int iint iiint oint prod
                     infty cdot) are valid names and are written out as integral, integral.double, integral.triple,
                     integral.cont, product, oo, dot by `marked` (`aliasText`); `aliasOf` honours #let names.
      marked.ts      --add-holes, --close-open-calls, --marked, --visible-space-p, --times-star-p, --unary-after-p, --fn-paren-p
                     Ghost brackets (`opts.ghosts`, mathed-ghost-brackets, default true): a bracket without a closer gets a
                     dim ghost closer, not in the text. `ghostPlan` pairs the brackets as typed and finds where each ghost
                     stands (end of line, or before the closer of the ^( _( /( frac( slot the bracket was typed in);
                     `ghosts(line)` gives {open, at, closer} columns, `closeGhosts(line)` the line with real closers (export).
                     A drawn bracket is written `lr(\( ... #gp;)` so it sizes to its content; gp gb gc are dim glyphs
                     defined by the preamble. Function parens (sqrt( frac( ^( ) get a plain `)`. opts.ghosts must be part
                     of the app's render cache key (the typst source already differs, so a source-keyed cache is fine).
      prose.ts       --line-kind, --segments, --prose, --prose-body, --caret-stops
                     A line starting with "> " is forced prose, one starting with ">> " is strict prose (the rest is
                     one literal text run, no math). Their prefix and the quote marks of math strings are drawn
                     dim when `opts.markers` (mathed-show-markers, default true, exported from state.ts) is on;
                     the preamble then defines `pfx` and `qm` and leaves a left gutter of `gutter()` pt on every picture.
                     opts.markers must be part of the app's render cache key.
      raw.ts         --raw-pieces, --split-word, --raw-piece (letter products)
      body.ts        --preamble, --body
                     `letIndexOfError(lets, errLine)`: which #let line a typst error in `preamble(lets)+body` came from. The
                     app should drop that line from every other line's preamble and show the error on the #let line only
                     (mathed--note-bad-let does this in Emacs from the compiler's error location).
      units.ts       --unit-start, --unit-end, --strip-parens
      (Columns are UTF-16 units. An astral character, emoji or 𝔽, is two units that no stop, movement or delete splits:
       Buf.charBefore/charAfter/deleteChar/forwardChar/backwardChar count characters, stops are filtered with `insidePair`.
       The conformance test maps Emacs's character columns to UTF-16 columns for lines that contain one.)
      buf.ts         a one-line buffer with point and text properties (mathed-slash, -group, -den-group, -limit)
      edit.ts        `punctLeave(b)` (mathed--punct-leave): at the end of a one-symbol script or slash denominator whose text
                     ends in . : ? the punctuation moves out and the slot is left; mathedInsert runs it before a typed space
                     and the app should run it (inside an edit) before Enter, as mathed-newline does.
                     mathed-insert and helpers, mathed-delete-backward/forward, --convert-slashes, --snap, post-command
                     Ghost commit: `ghostAtPoint`, `commitGhost(b)`, `forwardCommit(b)` (mathed-forward) and `nextSlot(b)`
                     (mathed-next-slot) turn the ghost at the caret into a real closer and step past it. They change the
                     buffer, so the app must run them inside an edit (as the typing commands), not as a plain move.
      layout.ts      marker lookup, caret and selection geometry, other-frac-slot (--caret-xy, --mark-at ...)
    src/app/       the browser side
      render.ts      typst.ts compiler + renderer (WebAssembly): compile, query <mk>, render SVG, cache, job queue
      editor.ts      CodeMirror 6: widgets, caret overlay, key handling, mouse, undo, raw toggle, keymaps (home row, plain, vim)
      keymaps.ts     key tables as data (home, plain, vim): key name -> command name, the command list
      kblayout.ts    keyboard layout (QWERTY, Dvorak, Auto), chord labels, reserved-key check, help lines
      ink.ts         freehand strokes: state field, history effects, smoothing, `// ink:` encoding, the drawing layer
      tutorial.ts    the built-in tutorial as a template with {{command}} key placeholders; welcome.ts: the showcase above it
      main.ts, index.html, style.css, demo.ts
    test/          conformance test, corpus files, fixtures.json (Emacs output)
    tools/         dump.el (Emacs side of the test), make-names.sh, headless scripts
    public/        fonts (Mathed Sans), names.json, mathed-words.txt (+ its copyright file)
    build.ts, server.ts   Bun bundle + dev server on port 8930

## How it works

The document text is the source of truth. For each math or prose line the core builds a typst document
(`preamble` + `body`, the same text mathed.el compiles), typst.ts compiles it to a vector, the `<mk>` metadata
markers are read back with the compiler's `query`, and the vector is rendered to SVG. Results are cached by the
full typst source. The line widget (a CodeMirror replace decoration) shows the SVG; the caret is a div placed at the
marker of the current column (`caretXY`, as `mathed--caret-xy`). While a new picture compiles, the old one and the
caret stay up, as in Emacs.

Keys are handled by the core, not by CodeMirror's text input: every printable key, Backspace, Delete, Left/Right (move
through the stops of `caretStops`), Up/Down (by what is on screen, using marker positions), Home/End, Tab (next slot).
Text properties that mathed.el keeps on characters are one flag per character in a CodeMirror state field, mapped
through changes. Each command runs the core on the current line and dispatches the difference as one transaction,
so undo works per keystroke.

## Zoom and alignment

There is one text zoom, the editor's own (`setZoom` in `editor.ts`: scales `--em` and the picture scale `PX_PER_PT`, then
recomputes the prose wrap width). Ctrl +/-/0 and Ctrl+wheel (Chrome sends a desktop trackpad pinch as Ctrl+wheel) are
intercepted in `main.ts` and mapped to it, so the browser's page zoom is not used. Touch pinch stays the browser's
magnifier; phone mode ignores visualViewport resizes that only change the scale (it uses `height * scale` for `--vvh`).
Browser page zoom changed from outside still works: the window resize handler refits the wrap width.
Pictures have a left strip of `gutter()` pt (for the hanging `>`); each line widget gets a negative left margin of
gutter + the 2pt page margin so the first glyph sits at the text column, and `--gut` keeps the content's left padding
wide enough for the hanging marker.

## Keys

The keymap is chosen in Settings under Keys: plain (the default for a new visitor: arrows, Home/End, Ctrl+Z, Ctrl+Shift+Z, Ctrl+Backspace,
Ctrl+arrows by word), home row, or vim. Once chosen it is remembered in localStorage. A visitor from before the plain default who never
chose keeps the home-row keys and drawing on (`legacyUser` in `storage.ts`); a saved `tom` is migrated to `home`. A keymap is a table in
`src/app/keymaps.ts` from key name to command name; the commands themselves are in `createEditor` in `editor.ts`. The commands
`keys-home`, `keys-plain` and `keys-vim` switch keymaps (plain: `C-e h`; home row: `C-e` and the key that is p on Dvorak).

The home-row keymap is positional. Its names are `KeyboardEvent.code` values (`C-KeyJ`, `M-Semicolon`), so the same physical keys do the
same thing on QWERTY and Dvorak. The table's comments give the Dvorak letter. Typing is never
positional, and a few chords stay character based (`C-=`, `C-+`, `C--`, `C-0` zoom, `?` after the prefix). `keyNames` offers the physical
name first and the character name second, so plain and vim (character tables) work unchanged. CodeMirror's default keys that edit text in
ways this editor does not model (move or copy line, indent, Ctrl+Enter, ...) are removed (`safeKeymap`). In vim mode the prefix, F11 and Alt-t
are handled before vim sees the key.

Settings also has Keyboard layout: QWERTY, Dvorak or Auto (Chromium's `navigator.keyboard.getLayoutMap()`: KeyJ making h means Dvorak;
anything else, or no API, means QWERTY). The layout changes only the labels: help (`C-e ?`), the footer hints, the tutorial and the phone
hints. `label(command)` in `kblayout.ts` gives the chord as the user sees it, `chordName` is its inverse.

Home-row keymap, in Dvorak names (QWERTY in brackets):

    C-h C-t C-n C-s     left, down, up, right (C-j C-k C-l C-;); add Shift to select
    M-h M-s             word left, right (M-j M-;)     M-t M-n   page down, up (M-k M-l)
    C-a                 line start      M-a M-,   buffer start, end (M-a M-w)
    C-z, C-S-z          undo, redo (C-/ and C-S-/); there is no C-y redo
    C-Backspace         kill word backward (there is no C-w)      C-d   kill whole line (C-h)
    C-f                 search (C-y)
    C-= C-+ C-- C-0     zoom in, out, reset
    C-S-c C-S-x C-S-v   copy, cut, paste (C-S-i, C-S-b, C-S-.)
    F11                 focus mode
    Alt+Left, Alt+Right word left, right in every keymap (the browser's history back and forward are kept out)

Word moves are Emacs's `backward-word` and `forward-word` over the whole document (letters and digits are word characters, line
breaks are skipped like other separators), followed by mathed's snap to the nearest caret stop. So `alpha` and `sin` are one step each,
but a fraction is not jumped as a whole: `frac(a, b)` is three words. That is what mathed.el does.

The prefix is `C-e` (QWERTY: `C-d`); the status bar shows it while it waits. The next key does one of these, and any other key is
swallowed without a trace (Dvorak names):

    C-e C-e   line end              C-e C-s   save (downloads the .math file)
    C-e C-f   open (import)         C-e C-l   go to line
    C-e C-c   toggle a `// ` comment on the line or the selected lines
    C-e C-x   command palette (type a command name, Enter)
    C-e C-t   raw source of the line (also C-e t)      C-e C-a   AI simplify (also C-e a)
    C-e C-q   AI: do something else (asks what)       C-e RET, i, r, w   AI result: below, at caret, replace, copy
    C-g or Esc   cancel the AI request or dismiss its result
    C-e ?     list all keys      C-e f   focus mode
    C-e d     drawing on or off  C-e e   eraser on or off      C-e T   jump to the tutorial

Plain keymap: arrows, Ctrl+arrows by word, Ctrl+Backspace, Ctrl+Z, Ctrl+Shift+Z, `Alt-t` or `C-e t` for the raw line, `C-e a` and the other AI keys, `C-e ?`.

Ghost brackets (the core option `opts.ghosts`, Settings checkbox, on by default): an unclosed bracket shows a dim closer. Right or Tab at it
makes it real (`forwardCommit`, `nextSlot` in the core), typing the closer there gives one closer.

## Toolbar

One row at every width (a flex row with no wrapping; below the width of its content it scrolls sideways). Direct buttons: Documents,
Draw, Eraser, AI, Share, Settings (gear), `?`. File menu: Open file, Download .math, Insert picture, Tutorial, Demo text. View menu: Raw
line, Raw all, Phone mode, Focus mode. The menus open with Enter, Space or Down, move with Up and Down, close with Escape. The keymap and
the keyboard layout are in Settings. The status text sits at the right end and is cut with an ellipsis; the footer has the key hints and,
only when the keymap and layout in use really hit a browser-reserved chord, the note about it.

## Tutorial

`src/app/tutorial.ts` holds the Tutorial as a template in mathed itself (headings, `>>` text lines, math lines, exercises). `{{command}}`
is replaced by `label(command)` for the user's layout and keymap when the document is created (`{{home:command}}` always names the home-row
chord, `{{plain:command}}` the plain one); `[[text]]` marks the text an exercise asks you to type. It teaches the plain keys first and has a
Home-row keys section (switch with `C-e h`) and a section on the keys the browser keeps (focus mode, the Alt+Shift fallbacks; the same text is `BROWSER_NOTE` in
`kblayout.ts`, shown in Settings and in the help panel for home-row users).

There is one first document. `welcome.ts` has the short showcase (`SHOWCASE`), `renderWelcome()` puts the tutorial after it, and a first-time
visitor gets that text as the document "Welcome" with the caret on the empty try-it line. The tutorial starts at the line `# Tutorial`.
The `?` panel, the File menu, the palette command `tutorial` and `C-e T` all call `openTutorial` in `main.ts`: it looks for a line `# Tutorial`
in the open document and then in the others (so an older separate "Tutorial" document is found and kept), and scrolls there. Only when no
document has it, it makes one document "Welcome and tutorial". Repeated requests never make copies.

## Drawing

Draw is off for a new visitor (on for visitors from before that default, until they choose): with it on a mouse drag draws, a press that moves less than 4 px puts the caret down as before. With Draw off a drag selects
text. A pen always draws. A finger scrolls unless Draw is on and the phone keyboard's Ink key is on. The Eraser button (or Shift while
dragging) removes whole strokes it touches, as one undo step.

A stroke (`ink.ts`) belongs to the line it starts on: a CodeMirror state field of `{id, anchor, pts}`, the anchor a position mapped through
changes (a stroke goes when its whole line is deleted), the points in em (the math text size at zoom 1, 1.35 x 17 px) from the top left of
the text column of that line. Strokes are drawn in an SVG layer inside the scroller (so it scrolls with the text) with width 0.072 em, round
caps and joins, colour `opts.fg`, the ink of the text. Adding, erasing and line deletions are state effects with `invertedEffects`, so they
are undone and redone in the editor's history (a stroke is one step: `isolateHistory`).

Smoothing (Settings, Appearance, "Drawing smoothness", stored as `mathed-web:doc:smoothing`, default Smooth; it applies to new strokes):
Off keeps the pointer points (thinned to 0.03 em, quantized). Light is the older behaviour (two 1-2-1 passes, Catmull-Rom path). Smooth and
Strong use a lazy-pen stabilizer: the ink point trails the pointer on a virtual string of length R and moves along the line to the pointer by
(distance - R) only when the string is taut, and the live stroke shows the ink point (a faint line joins it to the pointer). R is 6 px
(Smooth) or 14 px (Strong) at zoom 1, kept in em (0.26 and 0.61) so it follows the zoom. On release the pointer path is cut at corners (the
path turns by more than 60 degrees over chords of 0.3 em, and a half-length chord turns by at least three quarters as much, so a tight
curve does not count), each piece is run through the stabilizer again from its start (so a corner is exact and not rounded by the string),
the ink point glides to the final pointer position, Ramer-Douglas-Peucker thins the piece (tolerance a quarter of the fit tolerance), and
Schneider's curve fitting (chord-length parametrization, Newton reparametrization, split at the worst point) produces cubic Beziers with a
maximum error of 0.04 em (Smooth) or 0.1 em (Strong). Control points are quantized to 1/64 em.

Saved text: `editor.getDocFull()` is the text plus one `// ink:` line per stroke. A point list (Off, Light, and every stroke saved by older
versions) is `// ink:LINE DATA`: zigzag varints of the first point and then the steps in 1/32 em, base64url. A fitted stroke is
`// ink:LINE b DATA`: the same coding for the Bezier chain (start point, then control, control, end of each piece) in 1/64 em, drawn exactly
as saved. A typical circle takes 67 characters fitted against 191 as a point list. The stored document, Download .math and Share link all use it; `setDoc` takes the same form and keeps the ink
lines out of the text. Emacs sees comment lines. Limitation: line positions of lines far off screen are CodeMirror's estimates until they
have been scrolled into view, so strokes on such lines can sit a little off until then.

### Keys the browser keeps (Ctrl+T, Ctrl+N, Ctrl+W)

A web page never sees Ctrl+T, Ctrl+N, Ctrl+W (and their Shift variants) in a normal tab. Chromium has the Keyboard Lock API
for this, but it only works while the page is fullscreen. The "Focus mode" button (or F11, or `C-e f`) calls
`requestFullscreen()` and then `navigator.keyboard.lock()`; leaving fullscreen (Esc held, F11 again, the button) calls
`unlock()`. The status bar says whether the keys are locked. While locked, Esc has to be held for a moment to leave fullscreen.
The first F11 press may be taken by the browser's own fullscreen (no lock); use the button or `C-e f` then.

On QWERTY the home-row chords for down and up are C-k and C-l, which the browser lets a page cancel (the keydown test
checks `preventDefault` for every chord; real Chrome treats Ctrl+L, K, D, H, U, Y as ordinary page keys, only Ctrl+T/N/W, their Shift
variants and Ctrl+Tab are reserved; headless Chromium cannot show browser shortcuts, so this part rests on Chrome's documented list).
Only C-t and C-n (down and up on Dvorak) remain reserved. The footer shows a focus-mode hint to every home-row user, QWERTY or Dvorak (it captures every key), and names the two reserved chords on Dvorak only; plain and vim users never see it.

Alt fallbacks that work everywhere, with or without the lock (Dvorak names). Plain Alt-t and Alt-n are page down and page up in the home-row keymap,
so the fallbacks use Alt+Shift:

    M-S-t   down (C-t)      M-S-n   up (C-n)
    After C-e, a bare `t` works for C-t.

In Firefox and Safari there is no Keyboard Lock. The footer then says that C-t and C-n stay with the browser and
names the fallbacks. Other browser-reserved chords (Ctrl+Tab, Ctrl+PageUp, Alt+Left, Ctrl+Shift+C as devtools on some
setups) are not covered by the lock list; the home-row keymap does not use them except C-S-c, which Chromium lets a page handle.
The test (`tools/keys-test.mjs`) shows that headless Chromium accepts fullscreen and the lock.

### Desktop option (Tauri), not built

A Tauri wrapper around the same bundle would give a native window, where Ctrl+T, N, W and every other chord reach the page with
no fullscreen and no lock, and real file access: open and save a path directly (no download/upload dance), watch a file,
keep the document as a plain `.math` file. Costs: a Rust toolchain and a webview per platform (WebKitGTK on Linux, which
is not Chromium and differs in rendering and in the typst wasm speed), packaging, and updates. The web version stays the
easier thing to share. Emacs mathed already covers the "native editor" case; a wrapper only makes sense for someone who wants
the web editor as a daily driver.


## Conformance

`bun test` compares the TS core with mathed.el on `test/fixtures.json`, which `tools/dump.el` produces by running the
real elisp in `emacs --batch` over `test/corpus-*.txt` (the 188-line corpus, extra lines, 500 random strings) and
`test/edits*.txt` (typing with Backspace, Delete, Left, Right, Home, End; 772 scripts). Compared: tokens, stops,
mark columns, caret stops, prose segmentation, the marked typst, the body, the buffer + point + text properties after typing
char by char, and after the edit scripts. If mathed.el changes, run `bun run dump` and then `bun test`.

## Differences from the Emacs original

- Lines that are headings, comments or `#` code are edited as plain text (mathed-insert in Emacs applies its rules there too).
- Compiling runs on the main thread. A Web Worker would keep the UI free during long compiles; the `RenderService`
  interface (`request(src)` returns a result) is already async, so it is a drop-in change.
- `#rw` raw words use "DejaVu Sans Mono" in the preamble; only the bundled fonts exist in the browser, so typst falls back.
- Undo does not restore the text-property flags exactly (Emacs undo does).
- Not ported: export to typst/PDF, the manual, mathed--quote-raw (only used by export), legacy `a/b`
  conversion on Up from a denominator (the editing-time `a/b` conversion is ported).
- Single-line assumption in the core: bracket matching (`syntax-ppss`) looks at one line, not the whole buffer.

## Collaboration with Yjs (not built)

The core is already pure and works on one line at a time, so the shape fits. To add `y-codemirror.next`:
1. Put the document in a `Y.Text`, add `yCollab(ytext, awareness)` to the CodeMirror extensions, and drop the
   `onChange` localStorage hook (persist the Y.Doc instead, e.g. y-indexeddb).
2. The text-property flags (`flagsField`) are local view state today. Either keep them local (they are only hints for
   leaving slots, and a remote edit simply produces flags of 0, so behaviour degrades to plain typing rules) or store
   them in a `Y.Map` keyed by relative positions.
3. Remote cursors: `yCollab` draws them with CodeMirror decorations at document positions. Inside a replaced line widget
   they would appear at the line boundary; draw them like the local caret with `caretXY` from the remote column.
4. My transactions already carry user events and replace only the changed span of one line, which is what Yjs wants.
5. Each peer compiles its own pictures; the render cache key is the typst source, so nothing about rendering is shared.
   A server is only needed for the websocket provider (y-websocket or Hocuspocus).

## Publishing as a static site

    bun run site

builds `site/` (about 31 MB, of which the typst compiler wasm is 28 MB): minified `main.js` with no sourcemap, `index.html`,
`style.css`, `fonts/`, `wasm/`, `names.json`, `mathed-words.txt`, `assets.json` (file sizes for the progress bar), `NOTICE.txt` and
`LICENSES/` (SIL OFL 1.1 for the Noto-derived fonts, the SCOWL copyright, typst.ts and CodeMirror licenses; sources in `licenses/`).
Every URL is relative to `main.js`, so the folder works at a domain root or under a subpath such as
`https://user.github.io/mathed/`, even without a trailing slash. Upload the folder anywhere that serves static files and
sends `application/wasm` for `.wasm`. Turn on gzip or brotli if the host allows it (the wasm shrinks a lot).

`bun tools/serve-site.ts` serves `site/` at `http://localhost:8932/mathed/` to check a subpath. Environment switches:
`SLOW=40` (delay per 256 KB of wasm, to watch the progress bar), `GZIP=1` (gzip with no Content-Length), `BREAK_WASM=1`.

## For first-time visitors

- Loading: the editor text is visible at once; a bar under the toolbar shows bytes of the wasm download. The total comes from
  `assets.json`, so it is exact even when the server gzips without Content-Length; without that file the bar is indeterminate.
  If the wasm cannot load, the bar turns into an error message and the text stays editable (formulas are not drawn).
- Defaults for a new visitor: plain keys, Draw off, theme follows the system, yellow accent, markers and ghost brackets on, Smooth
  smoothing, phone mode offered (not forced) on touch screens. Their first document is the Welcome document (`welcome.ts` showcase, then the tutorial, see Tutorial below). A saved choice is always kept. The `?` button opens a small panel (tutorial, key list); nothing opens by itself.
- Security: `index.html` carries a Content-Security-Policy meta tag (scripts and workers from this site only, connections to this site and
  openrouter.ai, no inline script; the theme bootstrap is `theme-init.js`). The typst wasm glue's `new Function` calls are replaced at build
  time by a fixed table (`__wasmFn` in `build.ts`), so `unsafe-eval` is not needed. Pictures are only PNG, JPEG, WebP or GIF, checked by their
  magic bytes (`images.ts`); SVG and other formats are drawn into a PNG when inserted, and refused in files and links. Typst SVG goes
  through `sanitizeSvg`. Pyodide 0.29.5, SymPy and mpmath are served from `public/pyodide/` (pinned by sha256 in `build.ts`; the build
  refuses other bytes), and the model's sympy expression is parsed with `ast` and checked against a whitelist (`sympy-worker.js`), never `eval`ed as text.
- Storage: all of localStorage and sessionStorage goes through `storage.ts` (memory fallback, a warning bar with Download .math when storage
  is full or blocked). The document index is validated entry by entry and updated read-modify-write, and a change in another tab arrives through
  the `storage` event (an untouched tab reloads the text; if both changed this tab keeps its text and the other version becomes "<name> (other tab)").
- Tests: `nice -n 19 node tools/regress-test.mjs` (port 8982, parts in `tools/regress-part2.mjs`) covers the fixes above and counts CSP violations.
- Phones and tablets: a narrow or touch-only screen shows a note with an Enable phone mode button (never enabled by itself). See Phone mode below.

## Documents and sharing

- Documents live in localStorage. The first one keeps the old key `mathed-web:doc`, so earlier text loads unchanged; the others are
  `mathed-web:doc:d:<id>`, the list is `mathed-web:doc:index`. The Documents menu has new, rename, switch and delete (confirmed
  in the page). Deleting the last document empties it.
- Share link: compresses the document with `CompressionStream("deflate-raw")`, base64url, into `#d=...`, copies the URL and shows
  it in a box. Opening such a link adds a new document called "Shared <date>" and clears the hash; a damaged link shows a message.
  Large documents make long URLs; some chat apps cut them.
- Download .math and Open file (opens as a new document named after the file). C-e C-s and C-e C-f do the same.
- Not built: "Copy as typst". mathed.el's export (`mathed--to-typst`) needs `mathed--quote-raw`, which is not ported (see below).

## Settings, AI, pictures, theme

Tests (each starts its own server on port 8934, run them one after the other): `nice -n 19 node tools/ai-test.mjs`,
`tools/image-test.mjs`, `tools/theme-test.mjs`. The AI test mocks OpenRouter with Playwright route interception (no key is
used); its sympy calls really run in Pyodide, so it needs network access to cdn.jsdelivr.net.

**AI (bring your own key).** `src/app/ai.ts` is a port of `mathed-ai.py` from the Emacs side: the same system prompt, the same `sympy`
tool declaration, up to 8 rounds of tool calls, `clean` for the answer, `reasoning.effort` (default low) and `provider.sort` (default
latency) in the request, and the user message `Instruction: ...\n\nSelection:\n...` plus the document's `#let` lines. The request goes
from the browser to `https://openrouter.ai/api/v1/chat/completions` with the user's key. `src/app/ai-ui.ts` ports what mathed.el does around
it: what to send (selection grown to balanced brackets, else the expression before a relation that ends the formula, else the line),
the result shown typeset under the editor, and accepting it (below with a leading `= ` when the source has no relation; at the
current caret, dropping a relation the result repeats; replace; copy). `a/b` in inserted lines becomes `frac(a, b)` with the core's
`convertSlashes`, as `mathed--convert-lines` does. SymPy runs in `src/app/sympy-worker.js`, a Web Worker that loads Pyodide 0.29.5
and sympy from cdn.jsdelivr.net the first time it is needed (progress in the status bar). The tool function and `numeric()` are ported
to Python in that file (the memory limit with `resource` is left out: Pyodide has none). Each tool call has a 10 s limit; a worker that
runs over, or is cancelled with Escape or C-g, is terminated and a fresh one starts on the next use.

Plain arithmetic (what `numeric()` accepts: `1/8 + frac(3, 8)`, `binom(10, 3)`, `2^10`, simple bounded integrals and sums) needs no key and
no network call to OpenRouter. A small TypeScript test (`looksNumeric`) only decides whether the worker is worth loading; the
decision itself is `numeric()` in Python, so Pyodide is downloaded (about 10 MB, cached by the browser) even for that case. Without a key
the AI commands open Settings at the key field. Errors (401, 402, 429, network, a model without tool support, timeouts) are shown as a
sentence in the result panel.

**Settings** (gear button): the OpenRouter key (password field; unchecked "Remember on this device" keeps it in sessionStorage, checked
in localStorage; Forget key removes both), the model menu, reasoning effort, provider sort, theme and the Show markers option
(`settings.showMarkers`, with `settings.onShowMarkers` callbacks, not yet connected to the core). The model menu shows a short list
at the top (the default `openai/gpt-6-luna`, then the newest model of a few families found in the live list by matching ids) above the whole list from
`https://openrouter.ai/api/v1/models` (no key needed), searchable, with context length and price per million tokens, only models that
list `tools` in `supported_parameters` (all of them when the API does not say). The list is cached in localStorage for a day.

**Pictures.** A picture is a line `#image("img:3f2a9c", width: 60%)`; the bytes are in IndexedDB under the first 6 hex digits of the
SHA-256 (longer if that id is taken by other bytes). The Image button, paste and drop of image files insert it under the current line.
Large pictures are scaled to 1600 px on the longest side and stored as WebP (JPEG if the browser cannot) at quality 0.85; PNG
stays PNG when it is small or transparent; GIF and SVG are kept as they are up to 1.5 MB. The line is drawn as an `<img>` by the editor
(typst is not involved); with the caret on it the line shows as text, with the picture under it, and a click on the picture puts the
caret there. A hash this browser does not have shows a placeholder. Download .math appends one comment line per picture,
`// img:3f2a9c data:image/webp;base64,...`, and Open file takes those lines out again and stores the pictures, so they never show in the
editor (a plain `.math` reader such as Emacs sees them as very long comments). Share link includes the pictures the same way when the
link stays under 200 KB, otherwise it is made without them and the share box says so.

**Theme.** Dark, Light or Follow system, in Settings, remembered in `mathed-web:doc:theme`. The page colours are CSS variables in
`style.css` (`:root` and `:root[data-theme="light"]`). The typst pictures use `opts.fg` and `opts.dim` of the core, which `theme.ts` sets
(light ink `#282828` on transparent paper); they are part of the typst source, so the render cache and `srcFor`'s memo are keyed by the theme
without any change in `src/core`. The native scrollbars are hidden.

## Phone mode

View menu, Phone mode (remembered in `mathed-web:doc:phone`; also works on desktop with a mouse). The editor content gets
`inputmode=none`, so a tap moves the caret and focuses the editor without the system keyboard, and `src/app/phone.ts` docks an
on-screen keyboard at the bottom (a flex child, so the document scrolls above it; safe-area insets respected). Keys call
`Editor.typeText` (the same `typeChar` as physical keys, one character at a time) and `Editor.pressKey` (backspace, enter, Tab,
arrows, Home/End, undo/redo, Raw), so all mathed behaviour is identical. Layers: abc (shift one-shot, double tap = caps lock), math
(digits, operators, fraction, scripts, sqrt, sum, integral, lim, binom, arrows and relations), Greek (lowercase, shift for capitals).
Long press on a key opens variants (slide to one, or lift and tap). Backspace and the arrows repeat when held. A hide key and a
floating button hide and bring back the keyboard. From 700 px width abc and math sit side by side.
Test: `nice -n 19 node tools/phone-test.mjs` (port 8933; compares every scenario with physical-key typing on a desktop page).

The caret is steady everywhere: CodeMirror's drawn cursor (`cursorBlinkRate: 0`) on text lines, the picture caret on math lines,
the native caret is transparent.
