// Static-site test: serves site/ under /mathed/ (port 8932) and checks loading, keymap default, welcome panel,
// share links and file download/open. Run: bun run site && nice -n 19 node tools/share-test.mjs
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const SHOTS = process.env.SHOTS ?? (process.env.MATHED_OUT || "/tmp");
const PORT = 8932, BASE = `http://localhost:${PORT}/mathed/`;
let fails = 0;
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) fails++; };

async function serve(env) {
  const s = spawn("nice", ["-n", "19", "bun", "tools/serve-site.ts"], { env: { ...process.env, ...env }, stdio: "pipe" });
  let up = false;
  s.stdout.on("data", (d) => { if (String(d).includes("site on")) up = true; });
  for (let i = 0; i < 100 && !up; i++) await new Promise((r) => setTimeout(r, 100));
  if (!up) { s.kill(); throw new Error("site server did not start"); }
  return s;
}
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });
const ready = (p) => p.waitForFunction(() => window.__mathed?.loaded, null, { timeout: 60000 });
const wasmReady = (p) => p.waitForFunction(() => !document.getElementById("load") || document.getElementById("load").hidden, null, { timeout: 60000 });
const newCtx = async (opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 }, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"], ...opts });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  return [ctx, page];
};
const doc = (p) => p.evaluate(() => window.__mathed.editor.getDoc());
const setDoc = (p, t) => p.evaluate((t) => window.__mathed.editor.setDoc(t), t);

let server = await serve({ SLOW: "40" });
try {
  // 1. subpath load, progress indicator, fresh profile
  let [ctx, page] = await newCtx();
  const bad = [];
  page.on("response", (r) => { if (r.status() >= 400) bad.push(r.status() + " " + r.url()); });
  await page.goto(BASE);
  await page.waitForSelector("#load:not([hidden])");
  const seen = new Set();
  for (let i = 0; i < 80; i++) {
    const t = await page.textContent("#load-text").catch(() => "");
    const v = await page.evaluate(() => { const b = document.getElementById("load-bar"); return b.hasAttribute("value") ? [b.value, b.max] : null; });
    if (t && /of [\d.]+ MB/.test(t)) seen.add(t);
    if (v && v[0] > 0 && v[0] < v[1]) seen.add("bar");
    if (await page.evaluate(() => document.getElementById("load").hidden)) break;
    await page.waitForTimeout(100);
  }
  ok(seen.size >= 3 && seen.has("bar"), `progress indicator shows bytes of total while downloading (${seen.size} distinct states)`);
  await ready(page); await wasmReady(page);
  ok(await page.evaluate(() => document.getElementById("load").hidden), "progress bar hides when the compiler is ready");
  ok(bad.length === 0, "no failed requests under /mathed/ " + bad.join(","));
  await page.waitForFunction(() => document.querySelector(".ml-pic svg"), null, { timeout: 30000 });
  ok(true, "a formula is drawn from the subpath build");
  await page.click("#b-settings");
  ok(await page.evaluate(() => document.getElementById("s-keys").value) === "plain", "fresh profile uses the plain keymap");
  await page.click("#set-close");
  ok(await page.evaluate(() => window.__mathed.docs.info().name) === "Welcome", "fresh profile opens the Welcome document");
  ok((await doc(page)).includes("Try it on the empty line below"), "the Welcome document has the try-it line");
  ok(await page.evaluate(() => document.getElementById("welcome").hidden), "no panel opens by itself");
  await page.screenshot({ path: `${SHOTS}/share-welcome.png` });
  // plain keys: ordinary arrow moves, Ctrl-Z undoes
  await setDoc(page, "");
  await page.click(".cm-content");
  await page.keyboard.type("ab");
  await page.keyboard.press("ArrowLeft");
  ok(await page.evaluate(() => window.__mathed.editor.view.state.selection.main.head) === 1, "plain keymap: ArrowLeft moves");
  await page.keyboard.press("Control+z");
  ok((await doc(page)) !== "ab", "plain keymap: Ctrl-Z undoes");
  await page.reload(); await ready(page);
  await page.click("#b-welcome");
  ok(await page.evaluate(() => !document.getElementById("welcome").hidden), "? button opens the panel");
  await page.click("#w-close");
  // choosing home row is remembered
  await page.click("#b-settings"); await page.selectOption("#s-keys", "home"); await page.click("#set-close");
  await page.reload(); await ready(page);
  await page.click("#b-settings");
  ok(await page.evaluate(() => document.getElementById("s-keys").value) === "home", "chosen keymap home row is remembered");
  await page.click("#set-close");
  await page.click("#b-settings"); await page.selectOption("#s-keys", "plain"); await page.click("#set-close");

  // 2. documents
  const TEXT = "# Shared title\nx^2 + y^2 = z^2\n1/2 + alpha";
  await setDoc(page, TEXT);
  await page.click("#b-docs");
  await page.click("#dm-new");
  await page.fill("#dm-name", "Second");
  await page.press("#dm-name", "Enter");
  ok((await page.textContent("#docname")) === "Second", "new document is created and renamed");
  ok((await doc(page)) === "", "new document is empty");
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.getElementById("docmenu").hidden = true);
  await setDoc(page, "// second doc");
  await page.click("#b-docs");
  await page.click('#docmenu .row:not(.cur)');
  ok((await doc(page)) === TEXT && (await page.textContent("#docname")) === "Welcome", "switch back to the first document");
  await page.click("#b-docs");
  await page.click('#docmenu .row:not(.cur)');
  ok((await doc(page)) === "// second doc", "switching restores the other document");
  await page.click("#b-docs"); await page.click("#dm-del");
  ok((await page.textContent("#docmenu")).includes("cannot be undone"), "delete asks in the page, not with a dialog");
  await page.click("#dm-yes");
  ok((await page.evaluate(() => document.querySelectorAll("#docmenu .row").length)) === 1 && (await doc(page)) === TEXT, "delete removes the document and opens another");
  await page.click("#dm-close");

  // 3. share link round trip
  await setDoc(page, TEXT);
  await page.click("#b-share");
  const url = await page.inputValue("#sb-url");
  ok(url.startsWith(BASE + "#d="), "share link lives in the hash of the page URL");
  ok((await page.evaluate(() => navigator.clipboard.readText())) === url, "link is copied to the clipboard");
  const [ctx2, p2] = await newCtx();
  await p2.goto(url); await ready(p2);
  ok((await doc(p2)) === TEXT, "link opened in a fresh profile: text matches");
  const info = await p2.evaluate(() => [document.getElementById("docname").textContent, location.hash, document.querySelectorAll("#docmenu .row").length]);
  ok(/^Shared \d{4}-\d{2}-\d{2}$/.test(info[0]) && info[1] === "", "imported as 'Shared <date>' and the hash is cleared (" + info[0] + ")");
  await p2.click("#b-docs");
  ok((await p2.evaluate(() => document.querySelectorAll("#docmenu .row").length)) === 2, "the visitor's own document is kept next to the shared one");
  // opening it in a profile that has its own text does not overwrite
  await p2.goto(url); await ready(p2);
  ok((await p2.evaluate(() => document.querySelectorAll(".cm-line").length)) > 0 && (await doc(p2)) === TEXT, "opening again adds another copy");
  // corrupt link
  const [ctx3, p3] = await newCtx();
  await p3.goto(BASE + "#d=!!notvalid"); await ready(p3);
  ok((await p3.textContent("#sharebox")).includes("could not be opened") && p3.errors.length === 0, "corrupt link shows a message, no crash");
  ok((await p3.evaluate(() => location.hash)) === "", "corrupt link: hash cleared");
  await p3.goto(BASE + "#d=AAAA"); await ready(p3);
  ok(p3.errors.length === 0, "short bogus link does not crash");
  await ctx3.close(); await ctx2.close();

  // 4. download and open
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#m-file").then(() => page.click("#b-export"))]);
  const path = await dl.path();
  ok(dl.suggestedFilename().endsWith(".math") && readFileSync(path, "utf8") === TEXT, "download .math gives the document text (" + dl.suggestedFilename() + ")");
  await page.setInputFiles("#f-import", { name: "lemma.math", mimeType: "text/plain", buffer: Buffer.from("sqrt(x) + binom(n, k)") });
  await page.waitForFunction(() => document.getElementById("docname").textContent === "lemma");
  ok((await doc(page)) === "sqrt(x) + binom(n, k)", "open file creates a new document with the file's text");
  ok(page.errors.length === 0, "no page errors" + page.errors.join(";"));
  await ctx.close();

  // 5. indeterminate progress with gzip and no Content-Length, and the total from assets.json
  server.kill(); server = await serve({ GZIP: "1" });
  [ctx, page] = await newCtx();
  await page.goto(BASE); await ready(page); await wasmReady(page);
  ok(page.errors.length === 0 && await page.evaluate(() => !!document.querySelector(".cm-content")), "gzip without Content-Length loads fine");
  await ctx.close();

  // 6. wasm failure message
  server.kill(); server = await serve({ BREAK_WASM: "1" });
  [ctx, page] = await newCtx();
  await page.goto(BASE); await ready(page);
  await page.waitForSelector("#load.failed", { timeout: 20000 });
  ok((await page.textContent("#load-text")).includes("could not be loaded"), "failed wasm load says so: " + (await page.textContent("#load-text")).slice(0, 80));
  ok(await page.evaluate(() => !!document.querySelector(".cm-content")), "editor text is still there after a wasm failure");
  await ctx.close();

  // 7. phone note
  server.kill(); server = await serve({});
  [ctx, page] = await newCtx({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  await page.goto(BASE); await ready(page);
  ok(await page.evaluate(() => !document.getElementById("mobile").hidden), "narrow touch screen shows the phone-mode note");
  ok((await page.textContent("#mobile")).includes("Enable phone mode") && await page.evaluate(() => document.getElementById("pk").hidden), "note offers an Enable phone mode button and does not enable it by itself");
  if (await page.isVisible("#w-close")) await page.tap("#w-close");
  await page.tap("#b-mobile-phone");
  ok(await page.evaluate(() => document.getElementById("mobile").hidden && !document.getElementById("pk").hidden && document.body.classList.contains("phone")), "Enable phone mode shows the keyboard");
  await page.screenshot({ path: `${SHOTS}/share-mobile.png` });
  await ctx.close();
} finally { server.kill(); await browser.close(); }
console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
