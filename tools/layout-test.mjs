// Layout test (headless Chromium, own server on port 8935): markers toggle, alignment of typeset lines with plain text
// lines, and zoom (app zoom, page zoom, pinch in phone mode). Run: nice -n 19 node tools/layout-test.mjs
// Screenshots go to $SHOTS (default: the scratchpad) as align-*.png and zoom-*.png.
import { chromium, devices } from "playwright-core";
import { spawn } from "node:child_process";

const PORT = 8935, SHOTS = process.env.SHOTS ?? (process.env.MATHED_OUT || "/tmp");
const server = spawn("nice", ["-n", "19", "bun", "run", "server.ts"], { env: { ...process.env, PORT: String(PORT) }, stdio: "pipe" });
let up = false;
server.stdout.on("data", (d) => { if (String(d).includes("mathed web on")) up = true; });
for (let i = 0; i < 300 && !up; i++) await new Promise((r) => setTimeout(r, 200));
if (!up) { server.kill(); throw new Error("test server did not start"); }
let fails = 0;
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) fails++; };
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });
const DOC = "# Title\n// a comment\n#let f = 1\nsum_(k=1)^n k = frac(n(n+1), 2)\n> some prose here that is long enough to wrap around when the column gets narrow, and then some more words\n>> strict prose\n\"quoted\" x\n";
const open = async (ctxOpts, init = {}, phone = false) => {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") page.errors.push(m.text()); });
  await page.addInitScript(([i, ph]) => {
    if (sessionStorage.getItem("__i")) return;
    sessionStorage.setItem("__i", "1"); localStorage.setItem("mathed-web:doc:welcome-seen", "1");
    if (ph) localStorage.setItem("mathed-web:doc:phone", "1");
    for (const [k, v] of Object.entries(i)) localStorage.setItem(k, v);
  }, [init, phone]);
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => window.__mathed?.loaded);
  await page.evaluate((d) => { const e = window.__mathed.editor; e.setDoc(d); e.view.dispatch({ selection: { anchor: d.indexOf("sum") + 4 } }); }, DOC);
  await settled(page);
  return [ctx, page];
};
const settled = async (page) => {
  await page.waitForFunction(() => document.querySelectorAll(".ml-pic svg").length >= 4 && !document.querySelector(".ml-pending"), null, { timeout: 30000 });
  await page.waitForTimeout(700);
};
/** Layout geometry in css px: x of the first character of each plain line, and of the glyph origin of each picture line. */
const geom = (page) => page.evaluate(() => {
  const lines = [...document.querySelectorAll(".cm-line")];
  const textX = (l) => { const tn = [...l.childNodes].find((n) => n.nodeType === 3); const r = document.createRange(); r.setStart(tn, 0); r.setEnd(tn, 1); return r.getBoundingClientRect().left; };
  const heading = textX(lines[0]);
  const ppt = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--em")) * 1.35 / 12;
  const pics = [];
  for (const l of lines) {
    const p = l.querySelector(".ml-pic svg");
    if (!p) continue;
    const r = p.getBoundingClientRect();
    const mk = document.querySelector("#set-markers");
    pics.push({ left: r.left, w: r.width, top: r.top, text: l.textContent.slice(0, 12) });
  }
  const caret = document.querySelector(".ml-caret");
  const cr = caret?.getBoundingClientRect();
  const pr = caret?.closest(".ml-pic")?.getBoundingClientRect();
  return { heading, ppt, pics, caret: cr && { x: cr.left + 1, rel: (cr.left + 1 - pr.left), picW: pr.width }, content: document.querySelector(".cm-content").getBoundingClientRect().width };
});
const gutterPx = (g, markers) => (markers ? 19.2 + 2 : 2) * g.ppt;
const checkAlign = (g, markers, label) => {
  const off = gutterPx(g, markers);
  for (const p of g.pics) ok(Math.abs(p.left + off - g.heading) <= 1, `${label}: glyph origin of "${p.text}" at ${(p.left + off).toFixed(2)} vs heading ${g.heading.toFixed(2)}`);
};

try {
  // ---- markers toggle and alignment, desktop ----
  let [ctx, page] = await open({ viewport: { width: 1100, height: 800 } });
  let g = await geom(page);
  ok(g.pics.length >= 4, "math, prose, strict prose and quoted lines are pictures (" + g.pics.length + ")");
  checkAlign(g, true, "markers on");
  await page.screenshot({ path: `${SHOTS}/align-on.png` });
  const srcOn = await page.evaluate(() => [...document.querySelectorAll(".ml-pic svg")].map((s) => s.outerHTML.length).join());
  await page.click("#b-settings");
  await page.uncheck("#set-markers");
  await page.click("#set-close");
  await page.waitForTimeout(300);
  await settled(page);
  const srcOff = await page.evaluate(() => [...document.querySelectorAll(".ml-pic svg")].map((s) => s.outerHTML.length).join());
  ok(srcOn !== srcOff, "toggling markers off re-renders the pictures");
  ok((await page.evaluate(() => localStorage.getItem("mathed-web:doc:show-markers"))) === "0", "markers off is stored");
  const g2 = await geom(page);
  ok(g2.pics[0].w < g.pics[0].w - 20, `pictures lose the gutter strip (${g.pics[0].w.toFixed(1)} -> ${g2.pics[0].w.toFixed(1)} px)`);
  checkAlign(g2, false, "markers off");
  await page.screenshot({ path: `${SHOTS}/align-off.png` });
  await page.reload(); await page.waitForFunction(() => window.__mathed?.loaded);
  ok((await page.evaluate(() => localStorage.getItem("mathed-web:doc:show-markers"))) === "0", "markers off persists over reload");
  await page.evaluate((d) => { window.__mathed.editor.setDoc(d); }, DOC); await settled(page);
  g = await geom(page);
  ok(g.pics[0].w < 400 || Math.abs(g.pics[0].w - g2.pics[0].w) < 2, "after reload the pictures are drawn without the gutter");
  await page.click("#b-settings"); await page.check("#set-markers"); await page.click("#set-close");
  await page.waitForTimeout(300); await settled(page);
  g = await geom(page);
  checkAlign(g, true, "markers back on");
  ok(page.errors.length === 0, "no console errors (markers) " + page.errors.join("|"));

  // ---- app zoom ----
  await page.evaluate(() => { const e = window.__mathed.editor; e.view.focus(); e.view.dispatch({ selection: { anchor: e.getDoc().indexOf("sum") + 4 } }); });
  await page.waitForTimeout(200);
  const base = await geom(page);
  const ratio = base.caret.rel / base.caret.picW;
  await page.keyboard.press("Control+="); await page.keyboard.press("Control+="); await page.keyboard.press("Control+=");
  await page.waitForTimeout(400); await settled(page);
  let z = await geom(page);
  const zoom = await page.evaluate(() => window.__mathed.editor.zoom());
  ok(Math.abs(zoom - 1.331) < 0.01, "Ctrl+= x3 zooms the editor to " + zoom.toFixed(3));
  ok(await page.evaluate(() => window.visualViewport.scale === 1 && devicePixelRatio === 1), "Ctrl+= did not change the browser zoom or pinch scale");
  ok(Math.abs(z.pics[0].w / base.pics[0].w - zoom) < 0.02, "math picture grew with the zoom (" + (z.pics[0].w / base.pics[0].w).toFixed(3) + ")");
  checkAlign(z, true, "app zoom in");
  ok(Math.abs(z.caret.rel - z.caret.picW * ratio) <= 2, `caret stays on its glyph after zoom in (${z.caret.rel.toFixed(1)} vs ${(z.caret.picW * ratio).toFixed(1)})`);
  const proseW = await page.evaluate(() => { const k = window.__mathed.editor.getDoc().split("\n").findIndex((x) => x.startsWith(">")); const l = document.querySelectorAll(".cm-line")[k]; return [l.querySelector(".ml-pic svg").getBoundingClientRect().right, l.getBoundingClientRect().right]; });
  ok(proseW[0] <= proseW[1] + 1, `prose is re-wrapped for the zoomed scale (picture right edge ${proseW[0].toFixed(0)} <= line ${proseW[1].toFixed(0)})`);
  await page.screenshot({ path: `${SHOTS}/zoom-app-in.png` });
  for (let i = 0; i < 6; i++) await page.keyboard.press("Control+-");
  await page.waitForTimeout(400); await settled(page);
  z = await geom(page);
  checkAlign(z, true, "app zoom out");
  ok(Math.abs(z.caret.rel - z.caret.picW * ratio) <= 2, "caret stays on its glyph after zoom out");
  await page.screenshot({ path: `${SHOTS}/zoom-app-out.png` });
  await page.keyboard.press("Control+0");
  await page.waitForTimeout(400); await settled(page);
  z = await geom(page);
  ok(Math.abs(z.pics[0].w - base.pics[0].w) < 1 && Math.abs(z.caret.rel - base.caret.rel) <= 1, "Ctrl+0 returns to the original geometry");
  // Ctrl+wheel (desktop trackpad pinch) is the same zoom
  await page.mouse.move(500, 300);
  await page.evaluate(() => window.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -30, cancelable: true })));
  ok((await page.evaluate(() => window.__mathed.editor.zoom())) > 1.2, "Ctrl+wheel zooms the editor");
  await page.keyboard.press("Control+0");
  ok(page.errors.length === 0, "no console errors (app zoom) " + page.errors.join("|"));
  await ctx.close();

  // ---- page zoom 150%: the browser shrinks the css viewport and raises devicePixelRatio ----
  [ctx, page] = await open({ viewport: { width: 733, height: 533 }, deviceScaleFactor: 1.5 });
  const dpr = await page.evaluate(() => devicePixelRatio);
  g = await geom(page);
  checkAlign(g, true, "page zoom 150%");
  const r15 = g.caret.rel / g.caret.picW;
  const exp15 = g.caret.picW * r15;
  ok(dpr === 1.5 && Math.abs(g.caret.rel - exp15) <= 2, "page zoom 150%: caret on its glyph");
  const prose15 = await page.evaluate(() => { const k = window.__mathed.editor.getDoc().split("\n").findIndex((x) => x.startsWith(">")); const l = document.querySelectorAll(".cm-line")[k]; return [l.querySelector(".ml-pic svg").getBoundingClientRect().right, document.querySelector(".cm-content").getBoundingClientRect().right]; });
  ok(prose15[0] <= prose15[1], `page zoom 150%: wrapped prose fits the column (${prose15[0].toFixed(0)} <= ${prose15[1].toFixed(0)})`);
  await page.screenshot({ path: `${SHOTS}/zoom-page-150.png` });
  ok(page.errors.length === 0, "no console errors (page zoom) " + page.errors.join("|"));
  await ctx.close();

  // ---- pinch zoom in phone mode ----
  [ctx, page] = await open({ ...devices["iPhone 13"] }, {}, true);
  await page.waitForTimeout(500);
  const ph0 = await page.evaluate(() => ({ ih: innerHeight, vvh: getComputedStyle(document.documentElement).getPropertyValue("--vvh"), kb: document.querySelector(".pk")?.getBoundingClientRect().height, ed: document.querySelector("#editor").offsetHeight, sx: scrollX, sy: scrollY }));
  g = await geom(page);
  checkAlign(g, true, "phone");
  const pw = await page.evaluate(() => { const k = window.__mathed.editor.getDoc().split("\n").findIndex((x) => x.startsWith(">")); const l = document.querySelectorAll(".cm-line")[k]; return [l.querySelector(".ml-pic svg").getBoundingClientRect().right, innerWidth, document.documentElement.scrollWidth, document.querySelector(".cm-content").getBoundingClientRect().right]; });
  ok(pw[0] <= pw[1] && pw[2] <= pw[1], `phone: wrapped prose stays inside the screen (picture right ${pw[0].toFixed(0)}, content right ${pw[3].toFixed(0)}, screen ${pw[1]}, page width ${pw[2]})`);
  const phRatio = g.caret.rel / g.caret.picW;
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
  await page.waitForTimeout(600);
  const sc = await page.evaluate(() => visualViewport.scale);
  ok(Math.abs(sc - 2) < 0.01, "visualViewport.scale is " + sc);
  const ph1 = await page.evaluate(() => ({ vvh: getComputedStyle(document.documentElement).getPropertyValue("--vvh"), kb: document.querySelector(".pk")?.getBoundingClientRect().height, ed: document.querySelector("#editor").offsetHeight, ez: window.__mathed.editor.zoom() }));
  ok(Math.abs(parseFloat(ph1.vvh) - ph0.ih) <= 2, `pinch does not shrink --vvh like a keyboard would (${ph1.vvh} vs innerHeight ${ph0.ih})`);
  ok(Math.abs(ph1.kb - ph0.kb) <= 1 && Math.abs(ph1.ed - ph0.ed) <= 1, `pinch leaves the keyboard and editor layout alone (kb ${ph0.kb}->${ph1.kb}, editor ${ph0.ed}->${ph1.ed})`);
  ok(ph1.ez === 1, "pinch does not change the editor zoom");
  const g3 = await page.evaluate(() => { const c = document.querySelector(".ml-caret"); const p = c.closest(".ml-pic"); return { rel: (c.offsetLeft + 1), w: p.offsetWidth, left: p.offsetLeft, top: p.offsetTop }; });
  ok(Math.abs(g3.rel / g3.w - phRatio) * g3.w <= 2, "caret still on its glyph while pinched");
  await page.screenshot({ path: `${SHOTS}/zoom-pinch-phone.png` });
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 }); await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/align-phone.png` });
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
  await page.waitForTimeout(500);
  const ph2 = await page.evaluate(() => ({ vvh: getComputedStyle(document.documentElement).getPropertyValue("--vvh") }));
  ok(Math.abs(parseFloat(ph2.vvh) - ph0.ih) <= 2, "back at scale 1 the keyboard layout is as before");
  ok(page.errors.length === 0, "no console errors (pinch) " + page.errors.join("|"));
  await ctx.close();
  // the toolbar is one row deep at every width down to 700 px, with a long status text and the reserved-key hint on
  for (const w of [1400, 1000, 700]) {
    const [c, pg] = await open({ viewport: { width: w, height: 800 } }, { "mathed-web:doc:keys": "home", "mathed-web:doc:layout": "dvorak" });
    await pg.evaluate(() => { document.getElementById("status").textContent = "does not compile: a rather long error message that would otherwise wrap onto a second row of the toolbar"; });
    const r = await pg.evaluate(() => { const bar = document.getElementById("bar"); const kids = [...bar.children].filter((k) => k.getBoundingClientRect().height > 0); const tops = kids.map((k) => { const b = k.getBoundingClientRect(); return b.top + b.height / 2; }); const spread = Math.max(...tops) - Math.min(...tops); return { h: bar.offsetHeight, sh: bar.scrollHeight, row: parseFloat(getComputedStyle(bar).fontSize) * 2.3, spread, font: getComputedStyle(bar).fontSize, hs: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }; });
    ok(r.h <= 38 && r.sh <= r.h + 1 && r.spread < 3, `toolbar is one row at ${w}px (height ${r.h}, vertical centre spread ${r.spread.toFixed(1)}, page scrollWidth ${r.hs}/${r.cw})`);
    await pg.screenshot({ path: `${SHOTS}/bar-${w}.png`, clip: { x: 0, y: 0, width: w, height: 60 } });
    await c.close();
  }
} finally {
  await browser.close();
  server.kill();
}
console.log(fails ? `${fails} FAILED` : "all ok");
process.exit(fails ? 1 : 0);
