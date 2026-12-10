// Theme test (headless Chromium, own server on port 8934): Dark / Light / Follow system, persistence, and the pixels
// of the typst pictures (dark ink on light paper in the light theme). Run: nice -n 19 node tools/theme-test.mjs
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";

const PORT = 8934, SHOTS = process.env.SHOTS ?? (process.env.MATHED_OUT || "/tmp");
const server = spawn("nice", ["-n", "19", "bun", "run", "server.ts"], { env: { ...process.env, PORT: String(PORT) }, stdio: "pipe" });
let up = false;
server.stdout.on("data", (d) => { if (String(d).includes("mathed web on")) up = true; });
for (let i = 0; i < 300 && !up; i++) await new Promise((r) => setTimeout(r, 200));
if (!up) { server.kill(); throw new Error("test server did not start"); }
let fails = 0;
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) fails++; };
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });

/** Mean luminance of the paper (the page background around the picture) and of the darkest/lightest ink in a screenshot of an element. */
async function pixels(page, sel) {
  const png = (await (await page.$(sel)).screenshot()).toString("base64");
  return page.evaluate(async (b64) => {
    const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    const lum = []; for (let i = 0; i < d.length; i += 4) lum.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
    lum.sort((a, b) => a - b);
    return { paper: lum[Math.floor(lum.length * 0.5)], darkest: lum[Math.floor(lum.length * 0.01)], lightest: lum[Math.floor(lum.length * 0.99)] };
  }, png);
}
const open = async (scheme, init = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 }, colorScheme: scheme });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.addInitScript((i) => { if (!sessionStorage.getItem("__i")) { sessionStorage.setItem("__i", "1"); localStorage.setItem("mathed-web:doc:welcome-seen", "1"); for (const [k, v] of Object.entries(i)) localStorage.setItem(k, v); } }, init);
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => window.__mathed?.loaded);
  await page.evaluate(() => { const e = window.__mathed.editor; e.setDoc("# Title\n// a comment\n#let f = 1\nsum_(k=1)^n k = frac(n(n+1), 2)\n"); e.view.dispatch({ selection: { anchor: 0 } }); });
  await page.waitForFunction(() => document.querySelectorAll(".ml-pic svg").length >= 1, null, { timeout: 30000 });
  return [ctx, page];
};
const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme);
const bodyBg = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

try {
  // system light: follow system by default
  let [ctx, page] = await open("light");
  ok((await theme(page)) === "light", "fresh profile follows the system (light)");
  let px = await pixels(page, ".cm-line:nth-child(4)");
  ok(px.paper > 200 && px.darkest < 110, `light theme: picture is dark ink on light paper (paper ${px.paper.toFixed(0)}, ink ${px.darkest.toFixed(0)})`);
  await page.screenshot({ path: `${SHOTS}/light-editor.png` });
  await page.click("#b-settings");
  await page.screenshot({ path: `${SHOTS}/light-settings.png` });
  ok(await page.evaluate(() => document.querySelector('input[name=theme][value=system]').checked), "Follow system is selected by default");
  await page.check('input[name=theme][value=dark]');
  await page.waitForTimeout(100);
  ok((await theme(page)) === "dark" && (await page.evaluate(() => localStorage.getItem("mathed-web:doc:theme"))) === "dark", "choosing Dark applies and stores it");
  await page.click("#set-close");
  await page.waitForFunction(() => { const r = document.querySelector(".ml-pic svg"); return !!r; });
  await page.waitForTimeout(1500);
  px = await pixels(page, ".cm-line:nth-child(4)");
  ok(px.paper < 80 && px.lightest > 150, `dark theme: light ink on dark paper (paper ${px.paper.toFixed(0)}, ink ${px.lightest.toFixed(0)})`);
  await page.reload(); await page.waitForFunction(() => window.__mathed?.loaded);
  ok((await theme(page)) === "dark", "dark choice survives reload even though the system is light");
  await page.click("#b-settings");
  await page.check('input[name=theme][value=light]');
  await page.reload(); await page.waitForFunction(() => window.__mathed?.loaded);
  ok((await theme(page)) === "light", "light choice persists");
  await page.click("#b-settings");
  await page.check('input[name=theme][value=system]');
  ok((await page.evaluate(() => localStorage.getItem("mathed-web:doc:theme"))) === null, "Follow system removes the stored choice");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(300);
  ok((await theme(page)) === "dark", "Follow system reacts to a change of the system scheme");
  ok(page.errors.length === 0, "no page errors: " + page.errors.join("|"));
  await ctx.close();

  // themed chrome in light: heading, code line, caret, phone keyboard, welcome panel
  [ctx, page] = await open("dark", { "mathed-web:doc:theme": "light", "mathed-web:doc:phone": "1" });
  ok((await theme(page)) === "light" && /251, 247, 234/.test(await bodyBg(page)), "stored light overrides a dark system: page background is light (" + await bodyBg(page) + ")");
  await page.waitForTimeout(1500);
  const cols = await page.evaluate(() => ({
    heading: getComputedStyle(document.querySelector(".ml-heading")).color, code: getComputedStyle(document.querySelector(".ml-code")).color,
    pk: getComputedStyle(document.querySelector(".pk")).backgroundColor, key: getComputedStyle(document.querySelector(".pk-key")).backgroundColor }));
  ok(!/235, 219, 178/.test(cols.heading + cols.code + cols.pk) && /24\d, 23\d, 2\d\d|2\d\d, 2\d\d, 2\d\d/.test(cols.pk), "heading, code line and phone keyboard use the light palette: " + JSON.stringify(cols));
  await page.screenshot({ path: `${SHOTS}/light-phone.png` });
  await page.click("#b-welcome");
  await page.screenshot({ path: `${SHOTS}/light-welcome.png` });
  await ctx.close();
} catch (e) {
  console.log("FAIL exception", e);
  fails++;
} finally {
  await browser.close();
  server.kill();
}
console.log(fails ? `${fails} FAILED` : "all ok");
process.exit(fails ? 1 : 0);
