import { marked } from "./marked";
import { prose, proseBody } from "./prose";
import { opts } from "./state";

/** mathed--gutter: width in pt of the strip left of every picture for the hanging > and >> prefix
 * (0 when opts.markers is false). Every line gets it, so text stays aligned. */
export const gutter = () => (opts.markers ? 1.6 * opts.size : 0);

/** mathed--fonts (sans). */
export const fonts = () =>
  '#set text(font: "Mathed Sans")\n#show math.equation: set text(font: "Mathed Sans Math")\n';

/** mathed--preamble */
export function preamble(lets: string): string {
  return (
    (opts.markers
      ? `#set page(width: auto, height: auto, margin: (left: ${2 + gutter()}pt, right: 2pt, y: 3pt), fill: none)\n`
      : "#set page(width: auto, height: auto, margin: (x: 2pt, y: 3pt), fill: none)\n") +
    `#set text(size: ${opts.size}pt, fill: rgb("${opts.fg}"))\n` +
    fonts() +
    "#set par(leading: 0.75em)\n" +
    "#let mk(i) = box(context { let p = here().position(); " +
    "[#metadata((p: p.page, i: i, x: p.x.pt(), y: p.y.pt())) <mk>] })\n" +
    // mkw: a marker at the start of a word and one at every letter inside it, at the glyph boundary
    // (measured, so kerning and narrow letters are right and the layout is unchanged).
    "#let mkw(cs, ps) = box(context { let p = here().position(); " +
    "for k in range(cs.len()) { let w = if k == 0 { 0pt } else { measure(text(ps.slice(0, k).join())).width }; " +
    "[#metadata((p: p.page, i: cs.at(k), x: p.x.pt() + w.pt(), y: p.y.pt())) <mk>] } })\n" +
    `#let ph = box(stroke: (paint: rgb("${opts.dim}"), thickness: 0.6pt, dash: "dotted"), width: 0.55em, height: 0.75em)\n` +
    `#let rw(s) = text(font: "DejaVu Sans Mono", size: 0.9em, fill: rgb("${opts.dim}"), s)\n` +
    (opts.markers
      ? `#let pfx(s) = context { let t = text(fill: rgb("${opts.dim}"), s); ` +
        "box(width: 0pt, h(-(measure(t).width + 0.3em.to-absolute())) + t) }\n" +
        `#let qm = text(fill: rgb("${opts.dim}"), "\\"")\n`
      : "") +
    (opts.ghosts
      ? [[ "gp", ")" ], [ "gb", "]" ], [ "gc", "}" ]].map(([n, c]) => `#let ${n} = text(fill: rgb("${opts.dim}"))[$${c}$]\n`).join("")
      : "") +
    '#let strut = math.class("opening", box(height: 0.8em, width: 0pt))\n' +
    lets + "\n"
  );
}

/** mathed--body */
export function body(line: string): string {
  const runs = prose(line);
  if (runs) return proseBody(line, runs);
  return `$ #strut; ${marked(line)} $`;
}

/** mathed--note-bad-let, the arithmetic of it: the typst source of a line is preamble(lets) followed by
 * its body, and the #let lines are the last lines of the preamble. Given the 1-based line number of a
 * typst error in that source, the index into lets.split("\n") of the #let line that caused it, or null
 * if the error is elsewhere. The app should exclude that #let line from every other line's preamble
 * and show the error on the #let line only. */
export function letIndexOfError(lets: string, errLine: number): number | null {
  if (!lets) return null;
  const first = preamble("").split("\n").length - 1; // line of the first #let (1-based)
  const idx = errLine - first;
  return idx >= 0 && idx < lets.split("\n").length ? idx : null;
}
