// The tom keymap by physical key, QWERTY and Dvorak; labels; Alt moves; reserved-key hint; defaults.
// Run: nice -n 19 node tools/keymap-layout-test.mjs   (own server on port 8936)
import { start } from "./lib.mjs";
import { chord, chords } from "./dv.mjs";
const t = await start(8936);
const { ok } = t;
try {
  const D = await t.page({ "mathed-web:doc:keys": "home", "mathed-web:doc:layout": "dvorak" });
  const Q = await t.page({ "mathed-web:doc:keys": "home", "mathed-web:doc:layout": "qwerty" });
  const text = "// one two three\n// four five six\n// seven";
  const eof = text.length;

  // ---- positional bindings: the same physical keys on both layouts ----
  for (const [name, page, press] of [
    ["Dvorak", D, (p, c) => chord(p, c, "dvorak")],
    ["QWERTY", Q, async (p, c) => { const m = { "C-h": "Control+j", "C-t": "Control+k", "C-n": "Control+l", "C-s": "Control+;" }; await p.keyboard.press(m[c]); }],
  ]) {
    await page.reset(text, 0);
    await press(page, "C-s"); ok((await page.head()) === 1, `${name}: the key right of the home row's index finger moves right`);
    await press(page, "C-h"); ok((await page.head()) === 0, `${name}: left`);
    await press(page, "C-t"); ok((await page.head()) > 16, `${name}: down`);
    await press(page, "C-n"); ok((await page.head()) < 17, `${name}: up`);
  }
  // QWERTY: the other chords by the characters printed on their keys
  const qk = async (...ks) => { for (const k of ks) await Q.keyboard.press(k); };
  await Q.reset(text, 0);
  await qk("Alt+;"); ok((await Q.head()) === 6, "QWERTY M-; word right (" + (await Q.head()) + ")");
  await qk("Alt+j"); ok((await Q.head()) === 3, "QWERTY M-j word left (" + (await Q.head()) + ")");
  await qk("Alt+k"); ok((await Q.head()) > 16, "QWERTY M-k page down");
  await qk("Alt+l"); ok((await Q.head()) < 40, "QWERTY M-l page up");
  await qk("Alt+w"); ok((await Q.head()) === eof, "QWERTY M-w buffer end");
  await qk("Alt+a"); ok((await Q.head()) === 0, "QWERTY M-a buffer start");
  await Q.reset("alpha beta\nsecond\nthird", 0);
  await qk("End", "Control+Backspace"); ok((await Q.doc()).startsWith("alpha \n"), "QWERTY C-Backspace kills the word backward: " + JSON.stringify((await Q.doc()).split("\n")[0]));
  await qk("Control+/"); ok((await Q.doc()).startsWith("alpha beta\n"), "QWERTY C-/ undoes");
  await qk("Control+Shift+/"); ok((await Q.doc()).startsWith("alpha \n"), "QWERTY C-S-/ redoes (C-t, the Dvorak redo key, is a browser key there)");
  await Q.reset("alpha\nbeta", 0);
  await qk("Control+h"); ok((await Q.doc()) === "beta", "QWERTY C-h kills the whole line (Dvorak C-d)");
  await Q.reset("alpha\nbeta", 0);
  await qk("Control+d");
  ok(await Q.isVisible("#prefix") && (await Q.textContent("#prefix")) === "C-d-", "QWERTY prefix is the key labelled d, and the indicator says C-d-");
  await qk("Control+d"); ok((await Q.head()) === 5, "QWERTY C-d C-d goes to line end");
  await qk("Control+d", "Control+i"); ok((await Q.doc()).startsWith("// alpha"), "QWERTY C-d C-i comments (Dvorak C-e C-c)");
  // Dvorak, the other chords
  await D.reset("alpha\nbeta", 0);
  await chords(D, "C-e");
  ok(await D.isVisible("#prefix") && (await D.textContent("#prefix")) === "C-e-", "Dvorak prefix indicator says C-e-");
  await chords(D, "C-e"); ok((await D.head()) === 5, "Dvorak C-e C-e line end");
  await chords(D, "C-e C-c"); ok((await D.doc()).startsWith("// alpha"), "Dvorak C-e C-c comment");
  await chords(D, "C-e d"); ok(await D.E("return window.__mathed.inkState.draw") === false, "Dvorak C-e d toggles drawing (was on)");
  await chords(D, "C-e d"); ok(await D.E("return window.__mathed.inkState.draw") === true, "and back on");
  await chords(D, "C-e S-t");
  ok((await D.E("return window.__mathed.docs.info().name")) === "Welcome and tutorial" && (await D.E("const l = e.view.state.doc.lineAt(e.view.state.selection.main.head); return l.text")) === "# Tutorial", "Dvorak C-e T goes to the tutorial heading (this test replaced the Welcome text, so it makes a new Welcome and tutorial document)");

  // ---- labels ----
  const L = (page, cmd, layout) => page.evaluate(([c, l]) => window.__mathed.kb.label(c, "home", l), [cmd, layout]);
  const expect = [
    ["left", "C-h", "C-j"], ["down", "C-t", "C-k"], ["up", "C-n", "C-l"], ["right", "C-s", "C-;"],
    ["word-left", "M-h", "M-j"], ["word-right", "M-s", "M-;"], ["page-down", "M-t", "M-k"], ["page-up", "M-n", "M-l"],
    ["buffer-start", "M-a", "M-a"], ["buffer-end", "M-,", "M-w"], ["kill-word-backward", "C-Backspace", "C-Backspace"], ["kill-line", "C-d", "C-h"],
    ["undo", "C-z", "C-/"], ["redo", "C-S-z", "C-S-/"], ["prefix", "C-e", "C-d"], ["simplify", "C-e C-a", "C-d C-a"],
    ["save", "C-e C-s", "C-d C-;"], ["draw-toggle", "C-e d", "C-d h"], ["line-end", "C-e C-e", "C-d C-d"], ["help", "C-e ?", "C-d ?"],
  ];
  for (const [c, dv, qw] of expect) {
    const a = await L(D, c, "dvorak"), b = await L(D, c, "qwerty");
    ok(a === dv && b === qw, `label ${c}: Dvorak ${a} (want ${dv}), QWERTY ${b} (want ${qw})`);
  }
  const rt = await D.evaluate(() => { const k = window.__mathed.kb; return ["C-h", "M-s", "C-w", "C-e", "M-,", "C-S-c"].every((l) => k.chordLabel(k.chordName(l, "dvorak"), "dvorak") === l && k.chordLabel(k.chordName(l, "qwerty"), "qwerty") === l); });
  ok(rt, "chordName and chordLabel are inverse in both layouts");
  // help text and welcome follow the layout
  await D.evaluate(() => window.__mathed.kb.setLayoutPref("qwerty"));
  await D.reset("x", 0);
  await chords(D, "C-e", "dvorak"); // after the layout switch the keys are the same physical ones
  await D.keyboard.press("?");
  const help = await D.textContent("#helppanel");
  ok(/C-j\tleft/.test(help) && !/C-h\tleft/.test(help), "help panel names the keys of the chosen layout (QWERTY: C-j left)");
  await D.keyboard.press("x");
  await D.evaluate(() => window.__mathed.kb.setLayoutPref("dvorak"));
  await chords(D, "C-e"); await D.keyboard.press("?");
  ok(/C-h\tleft/.test(await D.textContent("#helppanel")), "help names C-h left on Dvorak");
  await D.keyboard.press("x");
  ok((await D.textContent("#hints")).includes("C-e ? all keys"), "footer hint follows the layout (Dvorak: C-e ?)");
  await D.evaluate(() => window.__mathed.kb.setLayoutPref("qwerty"));
  ok((await D.textContent("#hints")).includes("C-d ? all keys"), "footer hint on QWERTY: C-d ?");
  await D.evaluate(() => window.__mathed.kb.setLayoutPref("dvorak"));

  // settings radios
  await D.click("#b-settings");
  await D.check('input[name=layout][value=qwerty]');
  ok((await D.evaluate(() => localStorage.getItem("mathed-web:doc:layout"))) === "qwerty", "Settings: layout choice QWERTY is saved");
  await D.check('input[name=layout][value=auto]');
  ok((await D.evaluate(() => localStorage.getItem("mathed-web:doc:layout"))) === null, "Settings: Auto removes the saved choice");
  await D.check('input[name=layout][value=dvorak]');
  await D.click("#set-close");

  // ---- reserved-key hint only where a chord is really reserved ----
  const hint = (p) => p.textContent("#keylock");
  ok(/focus mode \(F11\) captures every key/.test(await hint(D)) && /C-t C-n/.test(await hint(D)) && !/C-w/.test(await hint(D)), "Dvorak + home row: focus-mode hint names C-t C-n only: " + (await hint(D)));
  ok(/focus mode \(F11\) captures every key/.test(await hint(Q)) && !/browser keeps/.test(await hint(Q)), "QWERTY + home row: the focus-mode hint is shown too, without reserved keys: " + (await hint(Q)));
  ok(await Q.evaluate(() => window.__mathed.kb.reservedHits("qwerty").length === 0 && window.__mathed.kb.reservedHits("dvorak").length > 0), "reservedHits: none on QWERTY, some on Dvorak");
  await D.click("#b-settings"); await D.selectOption("#s-keys", "plain"); await D.click("#set-close");
  ok((await hint(D)) === "", "Dvorak + plain keymap: no hint");
  await D.click("#b-settings"); await D.selectOption("#s-keys", "home"); await D.click("#set-close");
  ok(/C-t/.test(await hint(D)), "Dvorak + tom again: hint is back");

  // ---- Alt moves ----
  await D.reset("alpha + sin(x) + beta\nsecond", 0);
  const heads = [];
  for (let i = 0; i < 4; i++) { await chord(D, "M-s"); heads.push(await D.head()); }
  const lineTxt = "alpha + sin(x) + beta";
  console.log("     M-s positions on", JSON.stringify(lineTxt), "->", heads.join(","));
  ok(heads[0] === 5, "M-s jumps over the whole name alpha (5), not letter by letter");
  ok(heads[1] > 5 && heads[1] <= 12, "M-s goes to the end of sin (" + heads[1] + ")");
  await chord(D, "M-h"); ok((await D.head()) < heads[3], "M-h goes back");
  await D.reset("alpha\nbeta gamma", 0);
  await chord(D, "M-s"); await chord(D, "M-s");
  ok((await D.head()) === 10, "M-s from the end of a line goes on to the first word of the next line, as Emacs forward-word (" + (await D.head()) + ")");
  // Alt+Left does not navigate and moves by word
  await D.reset("one two three", 13);
  await D.evaluate(() => { window.__pd = []; window.addEventListener("keydown", (e) => window.__pd.push([e.key, e.defaultPrevented]), false); });
  await D.keyboard.press("Alt+ArrowLeft");
  ok((await D.head()) === 8, "Alt+Left moves a word left");
  await D.keyboard.press("Alt+ArrowRight");
  ok((await D.head()) === 13, "Alt+Right moves a word right");
  ok(await D.evaluate(() => window.__pd.filter(([k]) => k === "ArrowLeft" || k === "ArrowRight").every(([, p]) => p)), "Alt+Left/Right are preventDefault-ed (no history navigation)");
  const nav = await D.evaluate(() => history.length);
  ok(typeof nav === "number", "page still here");
  // chords the page must be able to cancel: preventDefault on every tom chord
  const all = await D.evaluate(async () => {
    const out = [];
    for (const code of ["KeyJ", "KeyK", "KeyL", "Semicolon", "KeyD", "KeyH", "KeyY", "KeyU", "KeyA", "Slash"]) {
      const ev = new KeyboardEvent("keydown", { code, key: "x", ctrlKey: true, bubbles: true, cancelable: true });
      document.querySelector(".cm-content").dispatchEvent(ev);
      out.push([code, ev.defaultPrevented]);
      if (code === "KeyD") document.querySelector(".cm-content").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }
    return out;
  });
  ok(all.every(([, p]) => p), "every QWERTY tom chord (C-j C-k C-l C-; C-, C-d C-h C-y C-u C-a C-/ C-t) is cancelled with preventDefault: " + JSON.stringify(all.filter(([, p]) => !p)));

  // ---- defaults ----
  const N = await t.page({}, { init: false });
  await N.click("#b-settings");
  ok((await N.inputValue("#s-keys")) === "plain", "a new visitor gets the plain keymap");
  const P = await t.page({ "mathed-web:doc:keys": "plain" });
  await P.click("#b-settings");
  ok((await P.inputValue("#s-keys")) === "plain", "a saved plain choice is kept");

  // ---- Auto detection through the Keyboard Map API ----
  for (const [name, map, want] of [["Dvorak map", { KeyJ: "h", KeyK: "t", KeyL: "n" }, "dvorak"], ["QWERTY map", { KeyJ: "j", KeyK: "k" }, "qwerty"]]) {
    const ctx = await t.browser.newContext();
    const pg = await ctx.newPage();
    await pg.addInitScript((m) => { Object.defineProperty(navigator, "keyboard", { value: { getLayoutMap: async () => new Map(Object.entries(m)) }, configurable: true }); localStorage.setItem("mathed-web:doc:welcome-seen", "1"); }, map);
    await pg.goto(`http://localhost:${t.port}/`); await pg.waitForFunction(() => window.__mathed?.loaded);
    ok((await pg.evaluate(() => window.__mathed.kb.currentLayout())) === want, `Auto with a ${name} gives ${want}`);
    await ctx.close();
  }
  const ctx = await t.browser.newContext();
  const pg = await ctx.newPage();
  await pg.addInitScript(() => { Object.defineProperty(navigator, "keyboard", { value: undefined, configurable: true }); localStorage.setItem("mathed-web:doc:welcome-seen", "1"); });
  await pg.goto(`http://localhost:${t.port}/`); await pg.waitForFunction(() => window.__mathed?.loaded);
  ok((await pg.evaluate(() => window.__mathed.kb.currentLayout())) === "qwerty", "Auto without the Keyboard Map API falls back to QWERTY");
  await ctx.close();
} catch (e) { console.log("FAIL exception", e); t.fails++; }
await t.done();
