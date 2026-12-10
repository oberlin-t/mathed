// The built-in tutorial: new visitors, key names per layout, exercises, fresh copies. Run: nice -n 19 node tools/tutorial-test.mjs (port 8936)
import { start } from "./lib.mjs";
import { chord, chords } from "./dv.mjs";
const SHOTS = (process.env.MATHED_OUT || "/tmp");
const t = await start(8936);
const { ok } = t;
const dvorakMap = () => Object.defineProperty(navigator, "keyboard", { value: { getLayoutMap: async () => new Map(Object.entries({ KeyJ: "h", KeyK: "t", KeyL: "n" })) }, configurable: true });
try {
  // ---- a new visitor ----
  const ctx = await t.browser.newContext({ viewport: { width: 1100, height: 900 } });
  const N = await ctx.newPage();
  N.on("pageerror", (e) => t.errors.push(e.message));
  await N.addInitScript(dvorakMap);
  await N.goto(`http://localhost:${t.port}/`); await N.waitForFunction(() => window.__mathed?.loaded);
  N.E = (f, ...a) => N.evaluate(([f, a]) => (new Function("e", "a", f))(window.__mathed.editor, a), [f, a]);
  const info = await N.evaluate(() => ({ name: window.__mathed.docs.info().name, keys: localStorage.getItem("mathed-web:doc:keys"), text: window.__mathed.editor.getDoc(), layout: window.__mathed.kb.currentLayout() }));
  ok(info.name === "Welcome" && info.text.startsWith("# Welcome to mathed"), "a new visitor's first document is the Welcome document, not the tutorial");
  ok(await N.evaluate(() => document.getElementById("s-keys") === null) && (await N.evaluate(() => { document.getElementById("b-settings").click(); return document.getElementById("s-keys").value; })) === "plain", "a new visitor has the plain keymap");
  await N.click("#set-close");
  ok(!/\{\{|\[\[|\]\]/.test(info.text), "no placeholder is left in the rendered text");
  const tut = await N.evaluate(() => window.__mathed.tutorial.renderTutorial("dvorak", "plain"));
  ok(info.layout === "dvorak" && tut.includes("C-h left, C-t down, C-n up and C-s right") && tut.includes("Press C-e and then h"), "the Dvorak browser sees Dvorak key names in the home-row section");
  ok(!(await N.isVisible("#welcome")), "no panel opens by itself; the Welcome document is the greeting");
  await N.click("#b-welcome");
  ok((await N.textContent("#welcome")).includes("tutorial"), "the ? panel points at the tutorial");
  await N.click("#w-close");
  await N.waitForTimeout(3500);
  await N.screenshot({ path: `${SHOTS}/tut-new-visitor.png` });
  await ctx.close();

  // ---- key names resolve to commands, in both layouts ----
  for (const layout of ["dvorak", "qwerty"]) {
    const P = await t.page({ "mathed-web:doc:keys": "home", "mathed-web:doc:layout": layout });
    const r = await P.evaluate((layout) => {
      const k = window.__mathed.kb, tu = window.__mathed.tutorial;
      const text = tu.renderTutorial(layout, "home");
      const bad = [], seen = [];
      const valid = new Set();
      for (const cmd of tu.placeholders()) {
        const lab = k.label(cmd, "home", layout);
        if (!lab) { bad.push("no chord for " + cmd); continue; }
        const names = lab.split(" ").map((p) => k.chordName(p, layout));
        // the name must be bound to the command: top level, or after the prefix
        const km = k.KEYMAPS.home;
        const direct = names.length === 1 && Object.entries(km.keys).some(([n, c]) => n === names[0] && c === cmd);
        const viaPrefix = names.length === 2 && names[0] === km.prefix && Object.entries(km.leader).some(([n, c]) => n === names[1] && c === cmd);
        if (!direct && !viaPrefix) bad.push(`${cmd}: ${lab} is not bound to it`);
        for (const p of lab.split(" ")) valid.add(p);
        seen.push(lab);
      }
      // every chord-looking word in the text came from a placeholder
      for (let w of text.split(/\s+/)) {
        const m = /^([CM]-[^\s]*?)[.,;:]?$/.exec(w);
        if (!m) continue;
        const cand = valid.has(w) ? w : m[1];
        if (!valid.has(cand) && !valid.has(w) && !/^[CM]-(Z|Backspace|e)$/.test(cand)) bad.push("stray chord " + w);
      }
      return { bad, n: seen.length, sample: seen.slice(0, 5), has: text.includes(k.label("left", "home", layout) + " left, ") };
    }, layout);
    ok(r.bad.length === 0 && r.n > 20 && r.has, `${layout}: all ${r.n} keys named in the tutorial are bound to their command` + (r.bad.length ? " " + r.bad.join("; ") : "") + " e.g. " + r.sample.join(" | "));
    // press the movement keys the tutorial names, by physical key, and see them work
    await P.reset("one two three\nfour five six\nseven eight nine\n" + "x\n".repeat(60), 0);
    const lab = (c) => P.evaluate((c) => window.__mathed.kb.label(c), c);
    const press = async (c) => chords(P, await lab(c), layout);
    const h = () => P.head();
    await press("right"); ok((await h()) === 1, `${layout}: ${await lab("right")} moves right`);
    await press("left"); ok((await h()) === 0, `${layout}: ${await lab("left")} moves left`);
    await press("down"); ok((await h()) > 13, `${layout}: ${await lab("down")} moves down`);
    await press("up"); ok((await h()) < 14, `${layout}: ${await lab("up")} moves up`);
    await press("word-right"); ok((await h()) === 3, `${layout}: ${await lab("word-right")} moves a word right (${await h()})`);
    await press("word-left"); ok((await h()) === 0, `${layout}: ${await lab("word-left")} moves a word left`);
    await press("page-down"); ok((await h()) > 28, `${layout}: ${await lab("page-down")} page down`);
    await press("page-up"); ok((await h()) < 60, `${layout}: ${await lab("page-up")} page up`);
    await press("buffer-end"); ok((await h()) > 100, `${layout}: ${await lab("buffer-end")} buffer end`);
    await press("buffer-start"); ok((await h()) === 0, `${layout}: ${await lab("buffer-start")} buffer start`);
    await press("line-end"); ok((await h()) === 13, `${layout}: ${await lab("line-end")} line end`);
    await press("kill-line"); ok((await P.doc()).startsWith("four five six"), `${layout}: ${await lab("kill-line")} kills the line`);
    await press("undo"); ok((await P.doc()).startsWith("one two three"), `${layout}: ${await lab("undo")} undoes`);
    await press("redo"); ok((await P.doc()).startsWith("four five six"), `${layout}: ${await lab("redo")} redoes`);
    await P.context().close();
  }

  // ---- exercises are typeable ----
  const X = await t.page({ "mathed-web:doc:keys": "home" });
  const ex = await X.evaluate(() => window.__mathed.tutorial.exercises());
  console.log("     exercises:", JSON.stringify(ex));
  ok(ex.length >= 6, `the tutorial has ${ex.length} typed exercises`);
  for (const e of ex) {
    if (e === "(3+4)*5=") continue;
    await X.reset("", 0);
    await X.keyboard.type(e);
    await X.waitForTimeout(500);
    const d = await X.doc();
    ok(d.length > 0 && !(await X.textContent("#status")).startsWith("does not compile"), `exercise "${e}" types as ${JSON.stringify(d)}`);
  }
  await X.reset("", 0);
  await X.keyboard.type("(3+4)*5=");
  await chords(X, "C-e C-a", "dvorak");
  await X.waitForFunction(() => /computed here/.test(document.getElementById("aipanel").textContent), null, { timeout: 60000 }).catch(() => {});
  const panel = await X.evaluate(() => document.getElementById("aipanel").textContent);
  ok(/computed here/.test(panel) && (await X.$$("#aipanel .aip-line")).length >= 1, "exercise (3+4)*5= and the simplify key give a result computed here: " + JSON.stringify(panel.slice(-40)));

  // ---- opening it again makes a fresh copy ----
  const F = await t.page({ "mathed-web:doc:keys": "home" });
  await F.E("e.setDoc('my own text')");
  await F.click("#b-welcome");
  await F.click("#w-tut");
  await F.waitForTimeout(300);
  let s = await F.evaluate(() => ({ n: window.__mathed.docs.list.length, name: window.__mathed.docs.info().name, first: window.__mathed.docs.read("0"), cur: window.__mathed.editor.getDoc().slice(0, 10) }));
  ok(s.n === 2 && s.name === "Tutorial" && s.cur === "# Tutorial", "? then Open the tutorial adds a Tutorial document");
  ok(s.first === "my own text", "the earlier document is untouched");
  await F.E("e.view.dispatch({changes:{from:0,insert:'EDIT '}})");
  await F.click("#m-file"); await F.click("#b-tutorial");
  s = await F.evaluate(() => ({ n: window.__mathed.docs.list.length, docs: window.__mathed.docs.list.map((d) => window.__mathed.docs.read(d.id).slice(0, 6)) }));
  ok(s.n === 3 && s.docs.includes("EDIT #"), "a second request makes a third document and keeps the edited copy: " + JSON.stringify(s.docs));
  await F.keyboard.press("Escape");
  await chords(F, "C-e S-t", "dvorak");
  ok(await F.evaluate(() => window.__mathed.docs.list.length) === 4, "the key command opens one too");
  await F.waitForTimeout(3500);
  await F.screenshot({ path: `${SHOTS}/tut-qwerty.png` });
  for (const [i, y] of [[2, 1500], [3, 3000], [4, 5000]]) { await F.E("e.view.scrollDOM.scrollTop = a[0]", y); await F.waitForTimeout(2500); await F.screenshot({ path: `${SHOTS}/tut-scroll${i}.png` }); }
} catch (e) { console.log("FAIL exception", e); t.fails++; }
await t.done();
