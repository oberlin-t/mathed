// Phone mode test, headless Chromium with touch emulation. Run: nice -n 19 node tools/phone-test.mjs
// Starts its own dev server on port 8933. Screenshots go to $SHOTS (default: the scratchpad) as phone-*.png.
// Parity check: every scenario is typed with on-screen keys on a phone page and with physical keys on a desktop
// page; the document text and caret must be identical.
import { chromium, devices } from "playwright-core";
import { spawn } from "node:child_process";

const PORT = 8933;
const SHOTS = process.env.SHOTS ?? (process.env.MATHED_OUT || "/tmp");
const server = spawn("nice", ["-n", "19", "bun", "run", "server.ts"], { env: { ...process.env, PORT: String(PORT) }, stdio: "pipe" });
let up = false;
server.stdout.on("data", (d) => { if (String(d).includes("mathed web on")) up = true; });
for (let i = 0; i < 300 && !up; i++) await new Promise((r) => setTimeout(r, 200));
if (!up) { server.kill(); throw new Error("test server did not start"); }
const URL_ = `http://localhost:${PORT}/`;

let fails = 0;
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) fails++; };
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });
const init = () => { localStorage.setItem("mathed-web:doc:welcome-seen", "1"); };
const open = async (opts, phone) => {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(init);
  await page.addInitScript((p) => { if (p) localStorage.setItem("mathed-web:doc:phone", "1"); }, phone);
  await page.goto(URL_);
  await page.waitForFunction(() => window.__mathed?.loaded);
  return { ctx, page, errors };
};
const E = (page, f, ...a) => page.evaluate(([f, a]) => (new Function("e", "a", f))(window.__mathed.editor, a), [f, a]);
const doc = (page) => E(page, "return e.getDoc()");
const head = (page) => E(page, "return e.view.state.selection.main.head");
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/phone-${name}.png` });
const settle = (page) => page.waitForTimeout(250);

try {
  // ---- desktop: toolbar button, no phone UI by default ----
  {
    const { ctx, page } = await open({ viewport: { width: 1100, height: 800 } }, false);
    ok(await page.evaluate(() => document.getElementById("pk").hidden), "desktop: keyboard hidden by default");
    ok(await page.evaluate(() => document.getElementById("mobile").hidden), "desktop: no phone note");
    await page.click("#m-view"); await page.click("#b-phone");
    ok(await page.evaluate(() => !document.getElementById("pk").hidden && document.body.classList.contains("phone")), "desktop: Phone mode button shows the keyboard");
    ok(await page.evaluate(() => document.querySelector(".cm-content").getAttribute("inputmode") === "none"), "desktop: content inputmode none");
    ok(await page.evaluate(() => document.getElementById("pk").classList.contains("wide")), "desktop: wide layout (abc and math side by side)");
    await shot(page, "desktop-wide");
    await page.click("#m-view"); await page.click("#b-phone");
    ok(await page.evaluate(() => document.getElementById("pk").hidden && !document.querySelector(".cm-content").hasAttribute("inputmode")), "desktop: button turns it off again, inputmode removed");
    await ctx.close();
  }

  // ---- offer on a phone ----
  {
    const { ctx, page } = await open({ ...devices["iPhone 13"] }, false);
    ok(await page.evaluate(() => !document.getElementById("mobile").hidden), "phone: note offered");
    ok(await page.evaluate(() => document.getElementById("pk").hidden), "phone: not auto-enabled");
    await shot(page, "offer");
    await page.tap("#b-mobile-phone");
    ok(await page.evaluate(() => !document.getElementById("pk").hidden && document.getElementById("mobile").hidden), "phone: Enable phone mode button turns it on");
    await page.reload(); await page.waitForFunction(() => window.__mathed?.loaded);
    ok(await page.evaluate(() => !document.getElementById("pk").hidden), "phone: remembered after reload");
    await ctx.close();
  }

  // ---- parity ----
  const desk = await open({ viewport: { width: 1100, height: 800 } }, false);
  await E(desk.page, "e.setDoc('')");
  await desk.page.click(".cm-content");
  const ph = await open({ ...devices["iPhone 13"] }, true);
  const P = ph.page;
  await settle(P);
  ok(await P.evaluate(() => document.querySelector(".cm-content").getAttribute("inputmode") === "none"), "phone: content has inputmode none");

  const layerOf = () => P.evaluate(() => { const p = document.querySelector(".pk-panel"); return p ? p.className.replace("pk-panel pk-", "") : ""; });
  const tapK = async (k) => { await P.locator(`#pk .pk-key[data-k="${k}"]`).first().tap(); };
  const want = async (l) => { if ((await layerOf()) !== l) { await tapK("layer:" + l); } };
  const key = async (c) => {
    if (/[A-Z]/.test(c)) { await want("abc"); await tapK("shift"); await tapK(c); return; }
    if (/[a-z]/.test(c)) { await want("abc"); await tapK(c); return; }
    if (c === " ") { await tapK(" "); return; }
    await want("math"); await tapK(c);
  };
  // one step: [phone taps, desktop physical keys]
  const typed = (s) => [...s].map((c) => ({ tap: () => key(c), phys: (p) => p.keyboard.type(c) }));
  const press = (name, tap, phys) => ({ tap: tap ?? (() => tapK(name.toLowerCase())), phys: (p) => p.keyboard.press(phys ?? name) });
  const greek = (name) => ({ tap: async () => { await want("greek"); if (!(await P.locator(`#pk .pk-key[data-k="${name}"]`).count())) await tapK("gcaps"); await tapK(name); }, phys: (p) => p.keyboard.type(name) });
  const longp = (k, alt, text) => ({
    tap: async () => {
      await want("math");
      const el = P.locator(`#pk .pk-key[data-k="${k}"]`).first();
      const b = await el.boundingBox();
      await P.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await P.mouse.down();
      await P.waitForTimeout(550);
      const a = await P.locator(`.pk-pop .pk-alt[data-k="${alt}"]`).boundingBox();
      await P.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await P.mouse.up();
    },
    phys: (p) => p.keyboard.type(text),
  });
  const scenarios = {
    "x^2+y^2=1": typed("x^2+y^2=1"),
    "sum_n=1^N a_n": [{ tap: async () => { await want("math"); await tapK("sum_"); }, phys: (p) => p.keyboard.type("sum_") }, ...typed("n=1^N a_n")],
    "fraction 1/2, Tab, x": [...typed("1/2"), press("Tab"), ...typed("x")],
    "fraction then arrow keys": [...typed("1/x"), press("Right", undefined, "ArrowRight"), ...typed("+y"), press("Left", () => tapK("left"), "ArrowLeft"), press("Up", () => tapK("up"), "ArrowUp")],
    "greek alpha then x": [greek("alpha"), ...typed("x"), greek("Omega"), ...typed("^2")],
    "greek pi, theta": [greek("pi"), greek("theta"), ...typed("+1")],
    "backspace": [...typed("ab(c"), press("Backspace", () => tapK("backspace"), "Backspace"), press("Backspace", () => tapK("backspace"), "Backspace"), ...typed("d")],
    "backspace in a fraction": [...typed("1/23"), press("Backspace", () => tapK("backspace"), "Backspace"), press("Backspace", () => tapK("backspace"), "Backspace"), press("Backspace", () => tapK("backspace"), "Backspace")],
    "enter, two lines": [...typed("x=1"), press("Enter", () => tapK("enter"), "Enter"), ...typed("y=2")],
    "templates": [
      { tap: async () => { await want("math"); await tapK("sqrt("); }, phys: (p) => p.keyboard.type("sqrt(") }, ...typed("x"),
      press("Tab"), ...typed("+"),
      { tap: async () => { await want("math"); await tapK("lim_"); }, phys: (p) => p.keyboard.type("lim_") }, ...typed("n"),
      { tap: async () => { await want("math"); await tapK("->"); }, phys: (p) => p.keyboard.type("->") }, { tap: async () => { await want("math"); await tapK("oo"); }, phys: (p) => p.keyboard.type("oo") },
    ],
    "integral, binom, partial": [
      { tap: async () => { await want("math"); await tapK("integral_"); }, phys: (p) => p.keyboard.type("integral_") }, ...typed("0^1"),
      { tap: async () => { await want("math"); await tapK("binom("); }, phys: (p) => p.keyboard.type("binom(") }, ...typed("n"),
      { tap: async () => { await want("math"); await tapK("partial"); }, phys: (p) => p.keyboard.type("partial") }, ...typed("x"),
    ],
    "operators": [{ tap: async () => { await want("math"); await tapK("<="); }, phys: (p) => p.keyboard.type("<=") }, { tap: async () => { await want("math"); await tapK(">="); }, phys: (p) => p.keyboard.type(">=") },
      { tap: async () => { await want("math"); await tapK("!="); }, phys: (p) => p.keyboard.type("!=") }, ...typed("a<b>c!,.*")],
    "prose line": [...typed("> hello World"), press("Backspace", () => tapK("backspace"), "Backspace")],
    "capitals and caps lock": [
      { tap: async () => { await want("abc"); await tapK("shift"); await tapK("shift"); }, phys: () => {} },
      ...[..."ABC"].map((c) => ({ tap: async () => { await tapK(c); }, phys: (p) => p.keyboard.type(c) })),
      { tap: async () => { await tapK("shift"); }, phys: () => {} }, ...typed("d"),
    ],
    "long press = gives !=": [...typed("a"), longp("=", "!=", "!="), ...typed("b")],
    "long press ^ gives ^2": [...typed("x"), longp("^", "^2", "^2")],
    "long press + gives plus-minus": [...typed("a"), longp("+", "+-", "+-")],
    "long press letter gives Greek": [{
      tap: async () => {
        await want("abc");
        const b = await P.locator('#pk .pk-key[data-k="a"]').first().boundingBox();
        await P.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await P.mouse.down(); await P.waitForTimeout(550);
        const a = await P.locator('.pk-pop .pk-alt[data-k="alpha"]').boundingBox();
        await P.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await P.mouse.up();
      }, phys: (p) => p.keyboard.type("alpha"),
    }],
  };
  // clear both documents between scenarios
  for (const [name, steps] of Object.entries(scenarios)) {
    await E(desk.page, "e.setDoc(''); e.view.focus()");
    await E(P, "e.setDoc('')");
    for (const s of steps) { await s.phys(desk.page); await s.tap(); }
    await settle(P); await settle(desk.page);
    const [a, b] = [await doc(P), await doc(desk.page)];
    const [ha, hb] = [await head(P), await head(desk.page)];
    ok(a === b && ha === hb && a.length > 0, `parity "${name}": phone ${JSON.stringify(a)}@${ha} / desktop ${JSON.stringify(b)}@${hb}`);
    ok(await P.evaluate(() => document.activeElement?.getAttribute("inputmode") === "none" || !document.activeElement || document.activeElement === document.body), `  no system-keyboard input focused after "${name}"`);
  }

  // ---- every key renders (no typst error) ----
  {
    const items = new Set();
    for (const l of ["abc", "math", "greek"]) {
      await want(l);
      for (const k of await P.locator("#pk .pk-panel .pk-key").evaluateAll((els) => els.map((e) => [e.dataset.k, e.dataset.alt]))) items.add(k[0]);
    }
    // alternatives, from the popups of the math layer
    await want("math");
    const alts = await P.evaluate(async () => {
      const keys = [...document.querySelectorAll("#pk .pk-panel .pk-key")].filter((e) => e._key?.alt?.length);
      return keys.flatMap((e) => e._key.alt.map((a) => a.t));
    });
    await want("abc");
    const altsAbc = await P.evaluate(() => [...document.querySelectorAll("#pk .pk-panel .pk-key")].filter((e) => e._key?.alt?.length).flatMap((e) => e._key.alt.map((a) => a.t)));
    const texts = [...new Set([...items, ...alts, ...altsAbc])].filter((t) => t && !/^(layer:|shift$|gcaps$|backspace$|enter$|hide$|undo$|redo$|left$|right$|up$|down$|tab$|raw$|home$|end$)/.test(t));
    // render check in one document: one line per key text
    await E(P, "e.setDoc(a[0].map((t) => t + ' x').join('\\n'))", texts);
    await P.waitForTimeout(2500);
    const bad = await P.evaluate(() => [...document.querySelectorAll(".ml-pic.ml-err, .ml-pic.ml-fail, .cm-line.ml-fail")].length);
    ok(bad === 0, `all ${texts.length} key texts and alternatives render without typst errors (${bad} bad)`);
  }

  // ---- tap on a line: caret moves, editor focused, no system keyboard ----
  {
    await E(P, "e.setDoc(a[0])", "x^2+y^2=1\n1/2+1/3\nz=a+b");
    await P.waitForTimeout(1500);
    await shot(P, "doc");
    const lines = await P.locator(".ml-line").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }));
    ok(lines.length >= 3, "three typeset lines visible (" + lines.length + ")");
    const [x, y, w, h] = lines[1];
    await P.touchscreen.tap(x + w - 2, y + h / 2);
    await P.waitForTimeout(200);
    const hd = await head(P);
    const line2 = await E(P, "return e.view.state.doc.line(2).from");
    const line2to = await E(P, "return e.view.state.doc.line(2).to");
    ok(hd >= line2 && hd <= line2to, `tap on line 2 moves the caret there (${hd} in ${line2}..${line2to})`);
    ok(await P.evaluate(() => document.activeElement === document.querySelector(".cm-content") && document.activeElement.getAttribute("inputmode") === "none"), "tap focuses the editor with inputmode none (the OS keyboard stays down)");
    await P.touchscreen.tap(lines[0][0] + 3, lines[0][1] + 3);
    ok((await head(P)) <= 2, "tap at the start of line 1 puts the caret near the start (" + (await head(P)) + ")");
  }

  // ---- keyboard geometry: caret stays above the keyboard ----
  {
    await E(P, "e.setDoc(a[0])", Array.from({ length: 40 }, (_, i) => `x_${i}=${i}/2`).join("\n"));
    await P.waitForTimeout(800);
    await E(P, "e.view.dispatch({selection:{anchor:0}}); e.view.focus()");
    await tapK("enter"); // adds a line at the top; then go to the end
    for (let i = 0; i < 3; i++) await tapK("enter");
    await E(P, "e.view.dispatch({selection:{anchor:e.view.state.doc.length}}); e.view.focus()");
    for (const c of "y=1") await key(c);
    await tapK("enter"); await key("z");
    await P.waitForTimeout(500);
    const g = await P.evaluate(() => {
      const view = window.__mathed.editor.view;
      const c = view.coordsAtPos(view.state.selection.main.head);
      const pk = document.getElementById("pk").getBoundingClientRect();
      const ed = document.getElementById("editor").getBoundingClientRect();
      return { caretBottom: c.bottom, caretTop: c.top, pkTop: pk.top, edBottom: ed.bottom, edTop: ed.top, vh: innerHeight, pkBottom: pk.bottom };
    });
    ok(g.caretBottom <= g.pkTop + 1 && g.caretTop >= g.edTop - 1, `caret line is above the keyboard (caret ${Math.round(g.caretTop)}..${Math.round(g.caretBottom)}, keyboard top ${Math.round(g.pkTop)})`);
    ok(Math.abs(g.edBottom - g.pkTop) < 1 && g.pkBottom <= g.vh + 1, "editor ends where the keyboard starts; keyboard inside the viewport");
    const kh = await P.locator("#pk .pk-key").evaluateAll((els) => Math.min(...els.map((e) => e.getBoundingClientRect().height)));
    ok(kh >= 40, `keys are at least 40px tall (${kh})`);
  }

  // ---- layers, screenshots, geometry ----
  await E(P, "e.setDoc(a[0])", "x^2+y^2=1");
  await P.waitForTimeout(800);
  await want("abc"); await shot(P, "abc");
  await tapK("shift"); await shot(P, "abc-shift"); await tapK("shift"); await tapK("shift");
  await want("math"); await shot(P, "math");
  await want("greek"); await shot(P, "greek");
  await tapK("gcaps"); await shot(P, "greek-caps"); await tapK("gcaps");
  // popup
  {
    await want("math");
    const b = await P.locator('#pk .pk-key[data-k="="]').first().boundingBox();
    await P.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await P.mouse.down(); await P.waitForTimeout(550);
    await shot(P, "popup");
    ok(await P.evaluate(() => !document.querySelector(".pk-pop").hidden), "long press opens the popup");
    await P.mouse.up();
    // a tap on an entry while it is left open (finger lifted outside the popup)
    ok(await P.evaluate(() => !document.querySelector(".pk-pop").hidden), "popup stays open after release outside it");
    const a = await P.locator('.pk-pop .pk-alt[data-k="equiv"]').boundingBox();
    const before = await doc(P);
    await P.touchscreen.tap(a.x + a.width / 2, a.y + a.height / 2);
    ok((await doc(P)) !== before && (await doc(P)).includes("equiv"), "tapping a left-open popup entry types it");
    ok(await P.evaluate(() => document.querySelector(".pk-pop").hidden), "popup closes after the choice");
  }
  // backspace repeat
  {
    await E(P, "e.setDoc(''); e.view.focus()");
    await E(P, "e.typeText('abcdefghijkl')");
    await want("abc");
    const b = await P.locator('#pk .pk-key[data-k="backspace"]').first().boundingBox();
    await P.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await P.mouse.down(); await P.waitForTimeout(900); await P.mouse.up();
    const d = await doc(P);
    ok(d.length <= 8, `holding backspace repeats (left: "${d}")`);
  }
  // hide / fab
  {
    await tapK("hide");
    ok(await P.evaluate(() => document.getElementById("pk").hidden && !document.getElementById("pk-fab").hidden), "hide key hides the keyboard and shows the button");
    await shot(P, "hidden");
    await P.locator("#pk-fab").tap();
    ok(await P.evaluate(() => !document.getElementById("pk").hidden && document.getElementById("pk-fab").hidden), "the button brings the keyboard back");
    // undo, redo, raw
    await E(P, "e.setDoc(''); e.view.focus()");
    await key("x"); await P.waitForTimeout(800); await key("y");
    await tapK("undo"); const u = await doc(P);
    await tapK("redo"); const r = await doc(P);
    ok(u === "x" && r === "xy", `undo and redo keys (${JSON.stringify(u)} -> ${JSON.stringify(r)})`);
    await tapK("raw");
    ok(await P.evaluate(() => !!document.querySelector(".ml-rawline")), "Raw key shows the source line");
    await tapK("raw");
  }
  ok(ph.errors.length === 0, "no page errors on the phone page" + (ph.errors.length ? ": " + ph.errors[0] : ""));
  ok(desk.errors.length === 0, "no page errors on the desktop page" + (desk.errors.length ? ": " + desk.errors[0] : ""));
  await ph.ctx.close(); await desk.ctx.close();

  // ---- other sizes ----
  const sizes = {
    "360x740": { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    "landscape": { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    "tablet": { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    "tablet-landscape": { viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  };
  for (const [name, o] of Object.entries(sizes)) {
    const { ctx, page } = await open(o, true);
    await E(page, "e.setDoc(a[0])", "x^2+y^2=1\n1/2+sum_n=1^N a_n\n");
    await page.waitForTimeout(1800);
    await E(page, "e.view.dispatch({selection:{anchor:e.view.state.doc.length}, scrollIntoView:true}); e.view.focus()");
    await page.waitForTimeout(300);
    const g = await page.evaluate(() => {
      const keys = [...document.querySelectorAll("#pk .pk-key")];
      const pk = document.getElementById("pk").getBoundingClientRect();
      const view = window.__mathed.editor.view;
      const c = view.coordsAtPos(view.state.selection.main.head);
      return { minH: Math.min(...keys.map((e) => e.getBoundingClientRect().height)), minW: Math.min(...keys.map((e) => e.getBoundingClientRect().width)),
        over: keys.some((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < -0.5; }), pkTop: pk.top, pkH: pk.height, vh: innerHeight, caretBottom: c.bottom,
        scrollW: document.documentElement.scrollWidth, wide: document.getElementById("pk").classList.contains("wide") };
    });
    ok(g.minH >= 40 && !g.over && g.scrollW <= g.vh * 10 && g.scrollW <= (o.viewport.width + 1), `${name}: keys >= 40px tall (${g.minH}), none off-screen, no horizontal overflow, min key width ${Math.round(g.minW)}, wide=${g.wide}, keyboard ${Math.round(g.pkH)}px of ${g.vh}px`);
    ok(g.caretBottom <= g.pkTop + 1, `${name}: caret above the keyboard`);
    await shot(page, name);
    if (name === "360x740") {
      await page.locator('#pk .pk-key[data-k="layer:math"]').first().tap(); await page.waitForTimeout(100); await shot(page, "360-math");
      await page.locator('#pk .pk-key[data-k="layer:greek"]').first().tap(); await page.waitForTimeout(100); await shot(page, "360-greek");
    }
    if (g.wide) { await page.locator('#pk .pk-key[data-k="layer:greek"]').first().tap(); await page.waitForTimeout(100); await shot(page, name + "-greek"); }
    await ctx.close();
  }
} finally { server.kill(); await browser.close(); }
console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
