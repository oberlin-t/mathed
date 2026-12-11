// The caret inside a word stands at the glyph boundary: steps across wide letters (m) are wider
// than steps across narrow ones (i). A per-character interpolation between word ends would make them equal.
import { start } from "./lib.mjs";
const t = await start(8991);
for (const theme of ["dark", "light"]) {
  const page = await t.page({ "mathed-web:doc:theme": theme });
  const caretX = async (txt, col) => {
    await page.reset(txt, col);
    await page.waitForFunction(() => document.querySelector(".ml-caret"), null, { timeout: 8000 });
    await page.waitForTimeout(150);
    return +(await page.$eval(".ml-caret", (c) => parseFloat(c.style.left)));
  };
  for (const [name, pre, line] of [["prose", 2, "> mmmmiiii and more"], ["strict prose", 3, ">> mmmmiiii and more"], ["quoted", 1, '"mmmmiiii" + x']]) {
    const xs = [];
    for (let k = 0; k <= 8; k++) xs.push(await caretX(line, pre + k));
    const d = xs.slice(1).map((x, i) => x - xs[i]);
    t.ok(d.every((v) => v > 0.5), `${theme} ${name}: caret moves right at every letter (${d.map((v) => v.toFixed(1))})`);
    const m = (d[0] + d[1] + d[2] + d[3]) / 4, i = (d[4] + d[5] + d[6] + d[7]) / 4;
    t.ok(m > 1.8 * i, `${theme} ${name}: step across m (${m.toFixed(1)}px) is wider than across i (${i.toFixed(1)}px)`);
  }
}

// Astral characters and emoji sequences: columns are UTF-16 units; no marker inside a sequence.
{
  const page = await t.page({});
  const caretX = async (txt, col) => {
    await page.reset(txt, col);
    await page.waitForFunction(() => document.querySelector(".ml-caret"), null, { timeout: 8000 });
    await page.waitForTimeout(150);
    return +(await page.$eval(".ml-caret", (c) => parseFloat(c.style.left)));
  };
  // "> mm😀ii x": units: m=2 m=3 😀=4,5 i=6 i=7
  const a = [];
  for (const c of [2, 3, 4, 6, 7, 8]) a.push(await caretX("> mm😀ii x", c));
  const d = a.slice(1).map((v, i) => v - a[i]);
  t.ok(d.every((v) => v > 0.5), `emoji word: caret moves right at every stop (${d.map((v) => v.toFixed(1))})`);
  t.ok(d[0] > 1.8 * d[3], `emoji word: m step (${d[0].toFixed(1)}) wider than i step (${d[3].toFixed(1)})`);
  // "> 👍🏽ab x": 👍 = 2,3  🏽 = 4,5  a=6 b=7. The stop between 👍 and 🏽 (col 4) has no marker of its own: it is interpolated inside the sequence.
  const x2 = await caretX("> 👍🏽ab x", 2), x4 = await caretX("> 👍🏽ab x", 4), x6 = await caretX("> 👍🏽ab x", 6), x7 = await caretX("> 👍🏽ab x", 7);
  t.ok(x4 > x2 && x4 < x6 && x6 > x2 + 2 && x7 > x6 + 2, `skin-tone emoji: no marker inside the sequence (${x2.toFixed(1)}, ${x4.toFixed(1)}, ${x6.toFixed(1)}, ${x7.toFixed(1)})`);
  // math alphanumeric in a prose word: "> mm𝔸ii" (𝔸 = 4,5)
  const b = [];
  for (const c of [2, 3, 4, 6, 7, 8]) b.push(await caretX("> mm𝔸ii x", c));
  t.ok(b.slice(1).every((v, i) => v > b[i] + 0.5), `math alphanumeric: caret moves right at every stop (${b.map((v) => v.toFixed(1))})`);
}
await t.done();
