// Second half of tools/regress-test.mjs: editor and input fixes, and the defaults.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function run(t, csp) {
  const ok = t.ok;
  const rendered = (p, n = 1) => p.waitForFunction((n) => document.querySelectorAll(".ml-pic svg").length >= n, n, { timeout: 60000 });
  const press = (p, ...k) => p.keyboard.press(k.join("+"));
  try {
    // ===== I1 phone keyboard hide at wide width =====
    {
      const P = await t.page();
      await P.evaluate(() => window.__mathed.phone.enable()); await sleep(300);
      ok(await P.evaluate(() => getComputedStyle(document.getElementById("pk")).display !== "none"), "phone mode on: the keyboard is shown at 1100 px");
      await P.evaluate(() => window.__mathed.phone.disable()); await sleep(300);
      ok(await P.evaluate(() => getComputedStyle(document.getElementById("pk")).display === "none"), "phone mode off: the keyboard is gone at 1100 px (the [hidden] rule beats .pk.wide)");
      await P.evaluate(() => window.__mathed.phone.enable()); await sleep(200);
      await P.evaluate(() => { document.getElementById("pk").hidden = true; });
      ok(await P.evaluate(() => getComputedStyle(document.getElementById("pk")).display === "none"), "a hidden wide keyboard has display none");
      await P.ctx.close();
    }
    // ===== I2 ink layer follows the content =====
    {
      const P = await t.page();
      await P.reset(Array.from({ length: 90 }, (_, i) => "x_" + i).join("\n")); await sleep(2500);
      const tall = await P.evaluate(() => document.querySelector(".cm-scroller").scrollHeight);
      await P.reset("x\ny"); await sleep(1200);
      const m = await P.evaluate(() => { const s = document.querySelector(".cm-scroller"); return { sh: s.scrollHeight, ch: s.clientHeight, sw: s.scrollWidth, cw: s.clientWidth }; });
      ok(tall > 1500 && m.sh <= m.ch + 2, `after a short document the scroller shrinks back (${tall} -> ${m.sh}, view ${m.ch})`);
      ok(m.sw <= m.cw + 1, "the ink layer adds no horizontal scroll");
      await P.ctx.close();
    }
    // ===== I3 / I11 carets =====
    {
      const P = await t.page();
      await P.reset("a\n$ x\nb", 0); await P.E("e.view.dispatch({selection:{anchor:a[0]}})", 4); await rendered(P).catch(() => {}); await sleep(2500);
      const vis = () => [...document.querySelectorAll(".ml-caret, .ml-tcaret, .cm-cursor")].filter((n) => n.getClientRects().length && getComputedStyle(n.closest(".cm-cursorLayer") ?? n).display !== "none").length;
      const c = { carets: await P.evaluate(vis) };
      ok(c.carets === 1, "a line that does not compile shows exactly one caret " + JSON.stringify(c));
      await P.reset("x^2", 3); await rendered(P); await sleep(500);
      await P.keyboard.type("$"); await sleep(2500);
      const c2 = await P.evaluate(vis);
      ok(c2 === 1, "a picture kept after a failed compile has one caret, not two (" + c2 + ")");
      await P.reset("", 0); await P.E("e.toggleRaw()"); await sleep(300);
      ok(await P.evaluate(() => document.querySelectorAll(".ml-empty-caret").length === 0), "raw line on an empty line: no extra caret from the empty-line marker");
      await P.ctx.close();
    }
    // ===== I4 zoom keeps the caret in view =====
    {
      const P = await t.page();
      await P.reset(Array.from({ length: 40 }, (_, i) => "x_" + i + " + y^2").join("\n"), 0);
      await P.E("e.view.dispatch({selection:{anchor:e.view.state.doc.length},scrollIntoView:true}); e.view.focus()"); await sleep(2500);
      for (let i = 0; i < 5; i++) await P.keyboard.press("Control+=");
      await sleep(5000);
      const v = await P.evaluate(() => { const c = document.querySelector(".ml-caret"); const s = document.querySelector(".cm-scroller").getBoundingClientRect(); const r = c?.getBoundingClientRect(); return r ? { ok: r.top >= s.top - 2 && r.bottom <= s.bottom + 2, top: r.top, bot: r.bottom, s0: s.top, s1: s.bottom } : null; });
      ok(v && v.ok, "after zooming in, the caret is scrolled into view " + JSON.stringify(v));
      await P.ctx.close();
    }
    // ===== I5 clipboard =====
    {
      const P = await t.page();
      await P.reset("alpha + beta\ngamma", 0); await rendered(P, 2); await sleep(500);
      await P.evaluate(() => { const dt = new DataTransfer(); dt.setData("text/plain", "a￼b"); document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
      await sleep(200);
      ok((await P.doc()).startsWith("ab"), "pasted text loses U+FFFC: " + JSON.stringify((await P.doc()).slice(0, 12)));
      await P.E("e.view.dispatch({selection:{anchor:0,head:e.view.state.doc.length}})"); await sleep(300);
      // what Linux sends for a middle click over pictures: only breaks and U+FFFC
      await P.E("e.view.dispatch({selection:{anchor:e.view.state.doc.length}})");
      await P.evaluate(() => { const dt = new DataTransfer(); dt.setData("text/plain", "\uFFFC\n\uFFFC"); document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
      await sleep(200);
      ok((await P.doc()).endsWith("ab\nalpha + beta\ngamma") || (await P.doc()).includes("alpha + beta\ngamma\nalpha + beta\ngamma") || (await P.doc()).split("alpha + beta").length === 3, "a middle-click paste of a selection over pictures gives the source text: " + JSON.stringify(await P.doc()));
      await P.ctx.close();
    }
    // ===== I6 vim, I7 pending prefix, I8 leaking keys, I9 home =====
    {
      const P = await t.page({ "mathed-web:doc:keys": "vim" });
      await P.reset("x^2\ny", 0); await P.E("e.view.focus()");
      await press(P, "Control+e"); ok(await P.isVisible("#prefix"), "vim: C-e starts the prefix");
      await press(P, "t"); await sleep(200);
      ok(await P.evaluate(() => document.querySelector(".cm-line.ml-rawline") !== null), "vim: C-e t shows the raw line");
      await press(P, "Control+e"); await P.mouse.click(300, 400); await sleep(100);
      ok(!(await P.isVisible("#prefix")), "a click clears the pending prefix");
      await press(P, "Control+e"); await P.evaluate(() => document.getElementById("b-docs").focus()); await sleep(150);
      ok(!(await P.isVisible("#prefix")), "moving focus away clears the pending prefix");
      await P.ctx.close();
      for (const keys of ["plain", "home"]) {
        const Q = await t.page({ "mathed-web:doc:keys": keys });
        await Q.reset("one\ntwo\nthree", 0); await sleep(600);
        for (const k of ["Alt+ArrowDown", "Alt+ArrowUp", "Shift+Alt+ArrowDown", "Shift+Alt+ArrowUp", "Control+Enter", "Control+]", "Control+[", "Control+/"]) { await press(Q, k); }
        ok((await Q.doc()) === "one\ntwo\nthree", `${keys}: Alt+Up/Down, Ctrl+Enter, Ctrl+[ ] and Ctrl+/ do not change the text`);
        await Q.reset("> abc def", 9); await press(Q, "Home");
        const h = await Q.head();
        ok(h === 2, `${keys}: Home on a "> " prose line goes after the prefix (${h})`);
        await Q.reset(">> abc def", 10); await press(Q, "Home");
        ok((await Q.head()) === 3, `${keys}: Home on a ">> " line goes after the prefix (${await Q.head()})`);
        await Q.ctx.close();
      }
    }
    // ===== I10 redo caret, I12 setDoc history, I14 ink order =====
    {
      const P = await t.page({ "mathed-web:doc:keys": "plain" });
      await P.reset("", 0);
      for (const ch of "x^2 ") { await P.keyboard.type(ch); await sleep(120); }
      await sleep(600);
      const typed = [await P.doc(), await P.head()];
      await press(P, "Control+z"); await press(P, "Control+Shift+z");
      ok((await P.doc()) === typed[0] && (await P.head()) === typed[1], "redo restores the caret the edit left " + JSON.stringify({ typed, now: [await P.doc(), await P.head()] }));
      await P.E("e.setDoc(a[0])", "second document"); await sleep(200);
      await press(P, "Control+z");
      ok((await P.doc()) === "second document", "undo after opening a document does not walk back into the previous one");
      await P.E("e.setDoc(a[0])", "a\nb\nc");
      const ids = await P.evaluate(() => {
        const m = window.__mathed, v = m.editor.view, mk = (id) => ({ id, anchor: 0, pts: [0, 0, 1, 1] });
        for (const id of [101, 102, 103]) v.dispatch({ effects: m.ink.addInk.of({ stroke: mk(id) }), annotations: [] });
        const order = () => v.state.field(m.ink.inkField).map((s) => s.id).join(",");
        const a = order();
        v.dispatch({ effects: m.ink.removeInk.of({ ids: [102] }) });
        return { a, b: order() };
      });
      await press(P, "Control+z");
      const after = await P.evaluate(() => window.__mathed.editor.view.state.field(window.__mathed.ink.inkField).map((s) => s.id).join(","));
      ok(ids.a === "101,102,103" && after === "101,102,103", "undoing an erase puts the stroke back in its place " + JSON.stringify({ ids, after }));
      await P.ctx.close();
    }
    // ===== I13 narrow column, prose does not overflow =====
    {
      const P = await t.page({}, { viewport: { width: 380, height: 700 } });
      await P.reset("> The terms a_n tend to 0 when n grows, because abs(a_n) <= 1/n and the sum of them is finite for every x."); await sleep(500);
      for (let i = 0; i < 4; i++) await press(P, "Control+="); await sleep(4000);
      const m = await P.evaluate(() => { const s = document.querySelector(".cm-scroller"); return { sw: s.scrollWidth, cw: s.clientWidth }; });
      ok(m.sw <= m.cw + 2, `narrow window and high zoom: prose needs no horizontal scroll (${m.sw} <= ${m.cw})`);
      await P.ctx.close();
    }
    // ===== D1 defaults, D2 names =====
    {
      const N = await t.page({}, { init: false });
      const d = await N.evaluate(() => ({ keys: document.documentElement.dataset.theme, draw: window.__mathed.inkState.draw, name: window.__mathed.docs.info().name,
        sel: (document.getElementById("b-settings").click(), document.getElementById("s-keys").value), smooth: document.querySelector('input[name="smoothing"]:checked').value,
        theme: document.querySelector('input[name="theme"]:checked').value, accent: document.getElementById("set-accent").value,
        markers: document.getElementById("set-markers").checked, ghosts: document.getElementById("set-ghosts").checked, text: document.getElementById("settings").textContent }));
      ok(d.sel === "plain" && d.draw === false && d.theme === "system" && d.accent === "yellow" && d.markers && d.ghosts && d.smooth === "smooth" && d.name === "Welcome", "first-open defaults " + JSON.stringify({ ...d, text: undefined }));
      ok(!/\btom\b/i.test(d.text), "Settings never says tom");
      ok(await N.evaluate(() => [...document.querySelectorAll("#s-keys option")].map((o) => o.textContent).join("|").includes("home row")), "the keymap is called home row");
      await N.keyboard.press("Escape");
      await N.evaluate(() => document.getElementById("settings").hidden = true);
      // the welcome document: every line compiles, its claims are true
      await N.E("e.view.focus()");
      await rendered(N, 8); await sleep(3000);
      ok(await N.evaluate(() => document.querySelectorAll(".ml-fail, .ml-err").length === 0), "the Welcome document compiles line by line");
      ok(await N.evaluate(() => { const l = window.__mathed.editor.view.state.doc.lineAt(window.__mathed.editor.view.state.selection.main.head); return l.text === "" && window.__mathed.editor.view.state.doc.line(l.number - 1).text.includes("Try it on the empty line"); }), "the caret starts on the empty try-it line");
      await press(N, "Control+e"); await press(N, "h"); await sleep(300);
      ok((await N.evaluate(() => localStorage.getItem("mathed-web:doc:keys"))) === "home", "C-e then h really switches to the home-row keys (the Welcome document says so)");
      await N.screenshot({ path: `${process.env.SHOTS ?? (process.env.MATHED_OUT || "/tmp")}/fix-regress-welcome.png` });
      // help and hints
      await N.evaluate(() => window.__mathed.editor.runCommand("help")); await sleep(200);
      const helpText = await N.evaluate(() => document.getElementById("helppanel").textContent + document.getElementById("hints").textContent);
      ok(!/\btom\b/i.test(helpText) && /home row/.test(helpText), "help and hints say home row");
      const hint = await N.evaluate(() => document.getElementById("keylock").textContent);
      ok(/focus mode/.test(hint), "home-row users see the focus-mode hint: " + hint);
      await N.evaluate(() => window.__mathed.kb.KEYMAPS && document.getElementById("b-settings").click());
      await N.selectOption("#s-keys", "plain");
      ok((await N.evaluate(() => document.getElementById("keylock").textContent)) === "", "plain users do not see the focus-mode hint");
      await N.ctx.close();
      // a returning visitor keeps the old defaults; "tom" is migrated
      const R = await t.page({ "mathed-web:doc": "old", "mathed-web:doc:index": '[{"id":"0","name":"My notes"}]', "mathed-web:doc:keys": "tom" }, { init: false });
      ok(await R.evaluate(() => localStorage.getItem("mathed-web:doc:keys")) === "home", "a saved tom keymap is migrated to home");
      await R.ctx.close();
      const R2 = await t.page({ "mathed-web:doc": "old", "mathed-web:doc:index": '[{"id":"0","name":"My notes"}]' }, { init: false });
      ok(await R2.evaluate(() => window.__mathed.inkState.draw === false && (document.getElementById("b-settings").click(), document.getElementById("s-keys").value) === "home"), "a returning visitor who never chose keeps home row keys, drawing off (Draw is off for everyone)");
      await R2.ctx.close();
    }
    // ===== D5 draw: a press focuses and places the caret =====
    {
      const P = await t.page();
      await P.reset("alpha\nbeta + gamma", 0); await rendered(P, 2); await sleep(800);
      await P.evaluate(() => { document.activeElement.blur(); });
      await sleep(300);
      ok((await P.textContent("#status")) === "click to type", "editor not focused: the status says click to type");
      const op = await P.evaluate(() => getComputedStyle(document.querySelector(".ml-caret")).opacity);
      ok(+op < 1, "unfocused caret stays visible but dimmed (" + op + ")");
      const box = await (await P.$(".cm-line:nth-child(2)")).boundingBox();
      await P.mouse.move(box.x + 60, box.y + box.height / 2); await P.mouse.down(); await P.mouse.up(); await sleep(200);
      ok(await P.evaluate(() => window.__mathed.editor.view.hasFocus) && (await P.E("return e.view.state.doc.lineAt(e.view.state.selection.main.head).number")) === 2, "with Draw on, a press focuses the editor and puts the caret there");
      await P.ctx.close();
    }
    // ===== D7 enter in brackets, punctLeave, bad #let =====
    {
      const P = await t.page({ "mathed-web:doc:keys": "plain" });
      await P.reset("", 0);
      await P.keyboard.type("sum_n=1^N 1/n^2", { delay: 30 });
      await press(P, "Enter"); await sleep(200);
      const d = await P.doc();
      ok(d.split("\n")[0] === "sum_(n=1)^N 1/n^2" || d.split("\n")[0].startsWith("sum_") && d.split("\n").length === 2 && !d.split("\n")[1], "Enter inside brackets leaves the line intact and opens a new line below " + JSON.stringify(d));
      await P.reset("", 0);
      await P.keyboard.type("x_0.", { delay: 40 }); const before = await P.doc();
      await press(P, "Enter"); await sleep(200);
      const after = (await P.doc()).split("\n");
      ok(after.length === 2 && after[0] !== before && after[0].endsWith("."), "Enter moves a trailing period out of a script slot (punct-leave): " + JSON.stringify([before, after]));
      await P.reset("#let a = (\nx^2\ny + 1", 0); await sleep(3500);
      const r = await P.evaluate(() => ({ failLines: [...document.querySelectorAll(".cm-line.ml-fail")].map((l) => l.textContent), pics: document.querySelectorAll(".ml-pic svg").length, title: document.querySelector(".cm-line.ml-fail")?.title }));
      ok(r.pics >= 2 && r.failLines.length === 1 && r.failLines[0] === "#let a = (" && /does not compile/.test(r.title ?? ""), "a bad #let is isolated: other lines still render, the error is on the #let line only " + JSON.stringify(r));
      await P.ctx.close();
    }
  } catch (e) { console.log("FAIL exception (part 2)", e); t.fails++; }
}
