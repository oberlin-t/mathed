// Headless screenshot of the demo document: node tools/shot.mjs out.png [width height]
import { chromium } from "playwright-core";
const out = process.argv[2] ?? "/tmp/mathed-shot.png";
const w = +(process.argv[3] ?? 1100), h = +(process.argv[4] ?? 1000);
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on("console", (m) => { if (!m.text().startsWith("[mathed] key")) console.log("console:", m.text()); });
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto("http://localhost:8930/");
await page.waitForFunction(() => window.__mathed?.loaded, null, { timeout: 30000 });
await page.waitForFunction(() => document.querySelectorAll(".ml-pic svg").length > 20, null, { timeout: 60000 }).catch(() => console.log("timeout waiting for svgs"));
await page.waitForTimeout(1500);
console.log("svgs:", await page.evaluate(() => document.querySelectorAll(".ml-pic svg").length), "pending:", await page.evaluate(() => document.querySelectorAll(".ml-pending").length), "fail:", await page.evaluate(() => document.querySelectorAll(".ml-fail,.ml-err").length));
await page.screenshot({ path: out });
await browser.close();
