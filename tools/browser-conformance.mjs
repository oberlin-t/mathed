// End to end: type each corpus line into the real browser editor and compare the document
// with what mathed.el produced (test/fixtures.json). node tools/browser-conformance.mjs [max]
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
const fx = JSON.parse(readFileSync(new URL("../test/fixtures.json", import.meta.url), "utf8"));
const max = +(process.argv[2] ?? 400);
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto("http://localhost:8930/");
await page.waitForFunction(() => window.__mathed?.loaded);
await page.click(".cm-content");
let pass = 0, fail = 0, skipped = 0;
const bad = [];
for (const l of fx.lines.slice(0, max)) {
  if (l.kind !== "math" || l.typed.err || /[\t\n]/.test(l.input)) { skipped++; continue; }
  await page.evaluate(() => window.__mathed.editor.setDoc(""));
  await page.keyboard.type(l.input, { delay: 0 });
  const got = await page.evaluate(() => ({ doc: window.__mathed.editor.getDoc(), head: window.__mathed.editor.view.state.selection.main.head }));
  if (got.doc === l.typed.text && got.head === l.typed.point) pass++; else { fail++; if (bad.length < 10) bad.push({ input: l.input, emacs: l.typed.text, web: got.doc, ep: l.typed.point, wp: got.head }); }
}
console.log(`browser typing vs mathed.el: ${pass} pass, ${fail} fail, ${skipped} skipped (non-math kinds/tabs)`);
for (const b of bad) console.log(JSON.stringify(b));
await browser.close();
