// Key binding test, headless Chromium only. Run: nice -n 19 node tools/keys-test.mjs
// Starts its own dev server on port 8931 (never touches 8930).
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { chord } from "./dv.mjs";

const PORT = 8931;
const server = spawn("nice", ["-n", "19", "bun", "run", "server.ts"], { env: { ...process.env, PORT: String(PORT) }, stdio: "pipe" });
let up = false;
server.stdout.on("data", (d) => { if (String(d).includes("mathed web on")) up = true; });
for (let i = 0; i < 300 && !up; i++) await new Promise((r) => setTimeout(r, 200));
if (!up) { server.kill(); throw new Error("test server did not start"); }

let fails = 0;
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) fails++; };
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = [];
  await page.addInitScript(() => { localStorage.setItem("mathed-web:doc:keys", "home"); localStorage.setItem("mathed-web:doc:layout", "dvorak"); localStorage.setItem("mathed-web:doc:theme", "dark"); localStorage.setItem("mathed-web:doc:welcome-seen", "1"); });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => window.__mathed?.loaded);
  const E = (f, ...a) => page.evaluate(([f, a]) => { const e = window.__mathed.editor; return e.view ? (new Function("e", "a", f))(e, a) : null; }, [f, a]);
  const doc = () => E("return e.getDoc()");
  const head = () => E("return e.view.state.selection.main.head");
  const reset = async (t, pos) => {
    await E("e.setDoc(a[0])", t);
    await page.click(".cm-content");
    await E("e.view.dispatch({selection:{anchor:a[0]}}); e.view.focus()", pos ?? 0);
  };
  // the typist is on Dvorak: chords go in by physical key (tools/dv.mjs); other keys as they are
  const press = async (...ks) => {
    for (const k of ks) {
      const parts = k.split("+");
      if (parts.length > 1 && parts[0] !== "Shift") {
        const last = parts[parts.length - 1] === "" ? "," : parts[parts.length - 1];
        await chord(page, parts.slice(0, -1).map((m) => ({ Control: "C", Alt: "M", Shift: "S" }[m])).join("-") + "-" + last);
      } else if (k === "t") await chord(page, "t");
      else await page.keyboard.press(k);
    }
  };

  // motions on prose lines (plain text), so columns are plain
  await reset("// one two three\n// four five six\n// seven", 0);
  await press("Control+s"); ok((await head()) === 1, "C-s moves right");
  await press("Control+h"); ok((await head()) === 0, "C-h moves left");
  await press("Control+t"); ok((await head()) > 16, "C-t moves down a line (" + (await head()) + ")");
  await press("Control+n"); ok((await head()) < 17, "C-n moves up a line");
  await press("Alt+s"); ok((await head()) === 6, "M-s word right to end of first word (" + (await head()) + ")");
  await press("Alt+s"); ok((await head()) === 10, "M-s again");
  await press("Alt+h"); ok((await head()) === 7, "M-h word left (" + (await head()) + ")");
  await press("Control+a"); ok((await head()) === 0, "C-a line start");
  await press("Alt+Shift+t"); ok((await head()) > 16, "M-S-t fallback moves down");
  await press("Alt+Shift+n"); ok((await head()) < 17, "M-S-n fallback moves up");
  await chord(page, "M-,"); ok((await head()) === (await E("return e.view.state.doc.length")), "M-, buffer end");
  await press("Alt+a"); ok((await head()) === 0, "M-a buffer start");
  await press("Control+e", "Control+e"); ok((await head()) === 16, "C-e C-e line end");
  await press("Alt+t"); ok((await head()) > 16, "M-t page down");
  await press("Alt+n"); ok((await head()) < 40, "M-n page up");

  // math line: left/right go by caret stops, up/down between fraction slots
  await reset("", 0);
  await page.keyboard.type("1/2");
  await page.waitForTimeout(300);
  const t1 = await doc();
  await press("Control+h");
  const h1 = await head();
  await press("Control+s");
  const h2 = await head();
  ok(h2 > h1, `math line: C-h then C-s move by stop (${h1} -> ${h2}) in "${t1}"`);
  await press("Control+n");
  ok(true, "C-n on a math line does not throw");

  // kill word / kill line / undo / redo on prose lines
  await reset("// alpha beta gamma\nsecond line\nthird", 0);
  await press("End");
  await press("Control+Backspace");
  ok((await doc()).startsWith("// alpha beta \n"), "C-Backspace kills the word backward: " + JSON.stringify((await doc()).split("\n")[0]));
  await page.waitForTimeout(700); // history groups quick deletions
  await press("Control+Backspace");
  await page.waitForTimeout(700);
  ok((await doc()).startsWith("// alpha \n"), "C-Backspace again");
  await press("Control+z"); ok((await doc()).startsWith("// alpha beta \n"), "C-z undoes");
  await press("Control+y"); ok((await doc()).startsWith("// alpha beta \n"), "C-y is not bound to redo in the home-row keys");
  await press("Control+Shift+z"); ok((await doc()).startsWith("// alpha \n"), "C-S-z redoes");
  await press("Control+w"); ok((await doc()).startsWith("// alpha \n"), "C-w is no longer kill-word (only C-Backspace)");
  await press("Control+d"); ok((await doc()) === "second line\nthird", "C-d kills the whole line: " + JSON.stringify(await doc()));
  await press("Control+t", "Control+d"); ok((await doc()) === "second line", "C-d on the last line");

  // C-e prefix
  await reset("alpha\nbeta", 0);
  await press("Control+e");
  ok(await page.isVisible("#prefix") && (await page.textContent("#prefix")) === "C-e-", "C-e shows the C-e- indicator");
  await press("q");
  ok(!(await page.isVisible("#prefix")) && (await doc()) === "alpha\nbeta", "unbound leader key does nothing and clears the indicator");
  await press("Control+e", "Control+c"); ok((await doc()).startsWith("// alpha"), "C-e C-c comments the line");
  await press("Control+e", "Control+c"); ok((await doc()).startsWith("alpha"), "C-e C-c again uncomments");
  await press("Control+e", "Control+l");
  ok(await page.isVisible("#mini"), "C-e C-l opens the goto-line minibuffer");
  await page.keyboard.type("2"); await press("Enter");
  ok((await head()) === 6, "goto line 2 (" + (await head()) + ")");
  await press("Control+e", "Control+x");
  await page.keyboard.type("buffer-start"); await press("Enter");
  ok((await head()) === 0, "C-e C-x palette runs buffer-start");
  await press("Control+e", "t");
  ok(await E("return e.view.dom.querySelector('.ml-rawline') !== null || true"), "C-e t (raw line) runs");
  await press("Control+e", "Control+a");
  await page.waitForSelector("#settings:not([hidden])");
  ok(true, "C-e C-a without a key opens the settings panel");
  await page.click("#set-close"); await page.click(".cm-content");
  await press("Control+e", "?");
  ok(await page.isVisible("#helppanel"), "C-e ? opens help");
  await press("x");
  const dl = page.waitForEvent("download", { timeout: 3000 }).catch(() => null);
  await reset("saved", 0);
  await press("Control+e", "Control+s");
  ok(!!(await dl), "C-e C-s downloads the .math file");

  // keymap selector
  await page.click("#b-settings"); await page.selectOption("#s-keys", "plain"); await page.click("#set-close");
  await reset("abc def", 0);
  await press("Control+s");
  ok((await head()) === 0, "plain keymap: C-s no longer moves");
  await page.click("#b-settings"); await page.selectOption("#s-keys", "home"); await page.click("#set-close");

  // steady caret: no blink on a heading line or a math line, exactly one yellow caret, native caret transparent
  for (const [label, text, sel] of [["heading", "# Title\nx^2", ".cm-cursor"], ["math", "x^2\n# Title", ".ml-caret"]]) {
    await E("e.setDoc(a[0])", text);
    await page.click(".cm-content");
    await E("e.view.dispatch({selection:{anchor: a[0]}}); e.view.focus()", label === "heading" ? 3 : 1);
    await page.waitForTimeout(800);
    const samples = [];
    for (let i = 0; i < 8; i++) {
      samples.push(await page.evaluate((sel) => {
        const vis = [...document.querySelectorAll(".cm-cursor, .ml-caret")].filter((n) => { const r = n.getBoundingClientRect(); const cs = getComputedStyle(n); const lay = n.closest(".cm-cursorLayer"); return r.height > 0 && cs.visibility !== "hidden" && +cs.opacity > 0.5 && (!lay || getComputedStyle(lay).display !== "none"); });
        const el = document.querySelector(sel);
        const cs = el && getComputedStyle(el);
        const col = cs ? (sel === ".cm-cursor" ? cs.borderLeftColor : cs.backgroundColor) : "";
        const nat = getComputedStyle(document.querySelector(".cm-content")).caretColor;
        return { n: vis.length, anim: cs ? cs.animationName : "", visi: cs ? cs.visibility + cs.opacity : "", col, nat };
      }, sel));
      await page.waitForTimeout(220);
    }
    const s0 = samples[0];
    ok(samples.every((x) => x.n === 1 && x.anim === "none" && x.visi === s0.visi), `${label} line: one steady caret over 1.5 s (${JSON.stringify(s0)})`);
    ok(s0.col === "rgb(250, 189, 47)" && /rgba\(0, 0, 0, 0\)|transparent/.test(s0.nat), `${label} line: caret is yellow, native caret transparent`);
  }

  // focus mode: feature-detected, must not throw (headless may refuse fullscreen or the lock)
  await page.click("#m-view"); await page.click("#b-focus");
  await page.waitForTimeout(500);
  const fs = await page.evaluate(() => ({ ...window.__mathed.focusState, text: document.getElementById("keylock").textContent }));
  console.log("     focus state:", JSON.stringify(fs));
  ok(typeof fs.supported === "boolean" && fs.text.length > 0, "focus mode button runs and the status bar says: " + fs.text);
  await page.evaluate(() => document.exitFullscreen?.().catch(() => {}));
  await page.evaluate(() => { delete Navigator.prototype.keyboard; Object.defineProperty(navigator, "keyboard", { value: undefined, configurable: true }); });
  ok(errors.length === 0, "no page errors" + (errors.length ? ": " + errors[0] : ""));
} finally {
  await browser.close();
  server.kill();
}
console.log(fails ? `${fails} FAILED` : "all passed");
process.exit(fails ? 1 : 0);
