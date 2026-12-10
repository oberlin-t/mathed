// Headless typing test and latency measurement. node tools/typing.mjs [shot.png]
import { chromium } from "playwright-core";
const shot = process.argv[2];
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
const logs = [];
page.on("console", (m) => logs.push(m.text()));
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto("http://localhost:8930/");
await page.waitForFunction(() => window.__mathed?.loaded);
await page.waitForFunction(() => document.querySelectorAll(".ml-pic svg").length > 20, null, { timeout: 60000 });
await page.waitForTimeout(800);
if (!process.env.KEEP_DEMO) await page.evaluate(() => window.__mathed.editor.setDoc(""));
await page.waitForTimeout(100);
await page.click(".cm-content");
if (process.env.KEEP_DEMO) { await page.keyboard.press("Control+End"); await page.keyboard.press("Enter"); }
const lines = [
  "sum_(k=1)^n 1/k = e^(2piix) + P(A|B)",
  "int_0^(2pi) sin x/x dx = 1/(x+1)^2",
  "Let f be continuous on [a, b], so abs(f(x)) <= M.",
  "x^2y^3 + sum_n=1^N a_n",
];
const timings = [];
for (const l of lines) {
  for (const ch of l) {
    await page.keyboard.type(ch, { delay: 0 });
    await page.waitForTimeout(35); // human-ish gap; latency is measured in page from keydown
  }
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
}
await page.waitForTimeout(500);
const doc = await page.evaluate(() => window.__mathed.editor.getDoc());
console.log("doc:\n" + doc);
const stats = await page.evaluate(() => ({ ...window.__mathed.latencyStats(), samples: window.__mathed.latency.samples, compile: window.__mathed.latency.compile, dom: window.__mathed.latency.dom }));
console.log("latency", JSON.stringify({ n: stats.n, median: +stats.median.toFixed(1), p95: +stats.p95.toFixed(1), max: +stats.max.toFixed(1) }));
const c = [...stats.compile].sort((a, b) => a - b);
const d = [...stats.dom].sort((a, b) => a - b);
if (d.length) console.log("key -> svg in DOM (before paint): median", d[Math.floor(d.length / 2)].toFixed(1), "p95", d[Math.floor(d.length * 0.95)].toFixed(1));
if (c.length) console.log("typst compile only: median", c[Math.floor(c.length / 2)].toFixed(1), "p95", c[Math.floor(c.length * 0.95)].toFixed(1), "n", c.length);
// navigation: Up, Left x3, then type
await page.keyboard.press("ArrowUp");
for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
await page.keyboard.press("Backspace");
await page.waitForTimeout(300);
console.log("after nav+bs:\n" + await page.evaluate(() => window.__mathed.editor.getDoc()));
console.log("caret elements:", await page.evaluate(() => document.querySelectorAll(".ml-caret").length), "errors:", await page.evaluate(() => document.querySelectorAll(".ml-fail,.ml-err").length));
if (shot) await page.screenshot({ path: shot });
await browser.close();
