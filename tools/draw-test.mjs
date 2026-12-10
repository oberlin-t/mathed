// Freehand drawing. Run: nice -n 19 node tools/draw-test.mjs (port 8936)
import { start } from "./lib.mjs";
import { readFileSync } from "node:fs";
import { chord } from "./dv.mjs";
const SHOTS = (process.env.MATHED_OUT || "/tmp");
const t = await start(8936);
const { ok } = t;
try {
  const P = await t.page({ "mathed-web:doc:keys": "home" });
  // the field is not exported on window: read strokes through the saved text instead
  const full = () => P.E("return e.getDocFull()");
  const inkLines = async () => (await full()).split("\n").filter((l) => l.startsWith("// ink:"));
  const nInk = async () => (await inkLines()).length;
  const lineBox = (n) => P.evaluate((n) => { const r = document.querySelectorAll(".cm-line")[n - 1].getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, n);
  const wave = async (x, y, { n = 14, dx = 10, amp = 8, shift = false } = {}) => {
    if (shift) await P.keyboard.down("Shift");
    await P.mouse.move(x, y); await P.mouse.down();
    for (let i = 1; i <= n; i++) await P.mouse.move(x + i * dx, y + Math.sin(i / 2) * amp, { steps: 2 });
    await P.mouse.up();
    if (shift) await P.keyboard.up("Shift");
    await P.waitForTimeout(100);
  };
  await P.reset("alpha + beta\ngamma^2\ndelta = 1/2\nepsilon", 0);
  await P.waitForTimeout(2500);
  ok(await P.evaluate(() => window.__mathed.inkState.draw === true), "Draw is on by default");
  ok((await P.getAttribute("#b-draw", "aria-pressed")) === "true", "the Draw button shows it is on");

  // ---- drawing ----
  let b2 = await lineBox(2);
  await wave(b2.x + 20, b2.y + b2.h / 2);
  ok((await nInk()) === 1, "a mouse drag draws one stroke");
  const line = (await inkLines())[0];
  ok(/^\/\/ ink:2 /.test(line), "it belongs to line 2, the line it started on: " + line.slice(0, 30));
  const info = await P.evaluate(() => { const g = document.querySelector(".ink-layer g"); const p = g.querySelector("path"); const cs = getComputedStyle(p); return { w: g.getAttribute("stroke-width"), n: g.children.length, cap: cs.strokeLinecap, join: cs.strokeLinejoin, col: cs.stroke, d: p.getAttribute("d").slice(0, 60), pe: getComputedStyle(document.querySelector(".ink-layer")).pointerEvents, sel: window.getSelection().toString() }; });
  const unit = await P.evaluate(() => 1.35 * 17 * window.__mathed.editor.zoom());
  ok(Math.abs(+info.w - 0.072 * unit) < 0.01, `stroke width is 0.072 em (${info.w}px for an em of ${unit}px)`);
  ok(info.cap === "round" && info.join === "round" && info.d.startsWith("M") && info.d.includes("C"), "round caps and joins, smoothed path: " + JSON.stringify(info));
  ok(info.pe === "none", "the layer lets clicks through");
  const head0 = await P.head();
  ok((await P.E("return e.view.state.selection.main.empty && e.view.state.doc.lineAt(e.view.state.selection.main.head).number")) === 2 && (await P.E("return e.view.hasFocus")), "a press while drawing focuses the editor and puts the caret on the line, without selecting text");
  await P.screenshot({ path: `${SHOTS}/draw-1-stroke.png` });

  // ---- a click still puts the caret down; draw off selects ----
  const b3 = await lineBox(3);
  await P.mouse.click(b3.x + 40, b3.y + b3.h / 2);
  await P.waitForTimeout(100);
  ok((await P.E("return e.view.state.doc.lineAt(e.view.state.selection.main.head).number")) === 3 && (await nInk()) === 1, "a click without movement places the caret on that line and draws nothing");
  const b1 = await lineBox(1);
  await P.mouse.move(b1.x + 5, b1.y + b1.h / 2); await P.mouse.down(); await P.mouse.move(b1.x + 200, b1.y + b1.h / 2, { steps: 6 }); await P.mouse.up();
  ok((await P.E("return e.view.state.selection.main.empty")) && (await nInk()) === 2, "with Draw on, a drag does not select (it drew a second stroke)");
  await P.click("#b-draw");
  ok((await P.getAttribute("#b-draw", "aria-pressed")) === "false", "the Draw button toggles off");
  const n0 = await nInk();
  await P.mouse.move(b1.x + 5, b1.y + b1.h / 2); await P.mouse.down(); await P.mouse.move(b1.x + 200, b1.y + b1.h / 2, { steps: 6 }); await P.mouse.up();
  ok((await nInk()) === n0 && !(await P.E("return e.view.state.selection.main.empty")), "with Draw off, a drag selects text and draws nothing");
  await P.click("#b-draw");
  await P.E("e.view.dispatch({selection:{anchor:0}})");

  // ---- eraser ----
  await P.click("#b-erase");
  ok((await P.getAttribute("#b-erase", "aria-pressed")) === "true", "Eraser button on");
  await P.mouse.move(b1.x + 100, b1.y - 6); await P.mouse.down(); await P.mouse.move(b1.x + 100, b1.y + b1.h + 6, { steps: 8 }); await P.mouse.up();
  await P.waitForTimeout(100);
  ok((await nInk()) === 1, "the eraser removes the whole stroke it touches (and only that one)");
  await P.click("#b-erase");
  // Shift-drag erases too
  b2 = await lineBox(2);
  await P.mouse.move(b2.x + 60, b2.y - 4); await P.keyboard.down("Shift"); await P.mouse.down(); await P.mouse.move(b2.x + 60, b2.y + b2.h + 4, { steps: 8 }); await P.mouse.up(); await P.keyboard.up("Shift");
  await P.waitForTimeout(100);
  ok((await nInk()) === 0, "Shift while dragging erases");

  // ---- undo and redo ----
  await P.E("e.view.focus()");
  await wave(b2.x + 20, b2.y + b2.h / 2);
  await wave(b2.x + 20, b2.y + b2.h / 2 + 12);
  ok((await nInk()) === 2, "two strokes");
  await chord(P, "C-z");
  ok((await nInk()) === 1, "undo removes the last stroke (one step per stroke)");
  await chord(P, "C-z");
  ok((await nInk()) === 0, "undo again removes the other");
  await chord(P, "C-S-z"); await chord(P, "C-S-z");
  ok((await nInk()) === 2, "redo twice brings both back (" + (await nInk()) + ")");
  // an erase is undoable
  await P.click("#b-erase");
  await P.mouse.move(b2.x + 80, b2.y - 4); await P.mouse.down(); await P.mouse.move(b2.x + 80, b2.y + b2.h + 20, { steps: 10 }); await P.mouse.up();
  ok((await nInk()) === 0, "one erase drag removed both strokes");
  await P.click("#b-erase");
  await P.E("e.view.focus()");
  await chord(P, "C-z");
  ok((await nInk()) === 2, "one undo brings both erased strokes back");
  // typing is a separate undo step
  await P.E("e.view.focus(); e.view.dispatch({selection:{anchor:0}})");
  await P.keyboard.type("q"); await P.waitForTimeout(700);
  await chord(P, "C-z");
  ok((await nInk()) === 2 && (await P.doc()).startsWith("alpha"), "undoing typing leaves the strokes");

  // ---- anchoring: insert a line above, delete the line ----
  const yOf = () => P.evaluate(() => { const p = document.querySelector(".ink-layer g path"); return p.getBoundingClientRect().top; });
  await P.waitForTimeout(200);
  const y0 = await yOf(), h1 = (await lineBox(1)).h;
  await P.E("e.view.dispatch({changes:{from:0,insert:'new first line\\n'}})");
  await P.waitForTimeout(1500);
  const y1 = await yOf();
  ok(y1 - y0 > h1 * 0.8 && (await inkLines())[0].startsWith("// ink:3 "), `a line inserted above moves the strokes down with their line (${y0.toFixed(0)} -> ${y1.toFixed(0)}, now line 3)`);
  await P.screenshot({ path: `${SHOTS}/draw-2-moved.png` });
  await P.E("e.view.dispatch({changes:{from:0,to:15}})");
  await P.waitForTimeout(800);
  ok(Math.abs((await yOf()) - y0) < 3, "and back up when the line is removed again");
  // delete line 2 (the anchor line)
  await P.E("e.view.dispatch({selection:{anchor:e.view.state.doc.line(2).from}}); e.runCommand('kill-line')");
  await P.waitForTimeout(300);
  ok((await nInk()) === 0, "deleting the anchor line removes its strokes");
  await P.E("e.view.focus()");
  await chord(P, "C-z");
  ok((await nInk()) === 2 && (await inkLines())[0].startsWith("// ink:2 "), "undoing the line deletion brings the strokes back");
  await chord(P, "C-S-z"); ok((await nInk()) === 0, "redo deletes them again");
  await chord(P, "C-z");

  // ---- theme colour and zoom ----
  await P.waitForTimeout(400);
  const colour = () => P.evaluate(() => getComputedStyle(document.querySelector(".ink-layer g path")).stroke);
  ok((await colour()) === "rgb(235, 219, 178)", "dark theme: strokes in the text ink " + (await colour()));
  await P.click("#b-settings"); await P.check("input[name=theme][value=light]"); await P.click("#set-close");
  await P.waitForTimeout(500);
  ok((await colour()) === "rgb(40, 40, 40)", "light theme: strokes follow (" + (await colour()) + ")");
  await P.screenshot({ path: `${SHOTS}/draw-3-light.png` });
  await P.click("#b-settings"); await P.check("input[name=theme][value=dark]"); await P.click("#set-close");
  const w1 = +(await P.getAttribute(".ink-layer g", "stroke-width"));
  await P.E("e.zoomBy(1.5)"); await P.waitForTimeout(1200);
  const w2 = +(await P.getAttribute(".ink-layer g", "stroke-width"));
  ok(Math.abs(w2 / w1 - 1.5) < 0.02, `stroke width scales with the zoom (${w1} -> ${w2})`);
  const box = await P.evaluate(() => { const p = document.querySelector(".ink-layer g path").getBoundingClientRect(); return p.width; });
  await P.E("e.zoomBy(1)"); await P.waitForTimeout(1200);
  const box1 = await P.evaluate(() => document.querySelector(".ink-layer g path").getBoundingClientRect().width);
  ok(Math.abs(box / box1 - 1.5) < 0.05, `and so does the stroke's size (${box1.toFixed(0)} -> ${box.toFixed(0)} px)`);

  // ---- save and open ----
  const before = await full();
  ok(/\n\/\/ ink:\d+ (b )?[A-Za-z0-9_-]+\n$/.test(before), "the saved text ends with // ink: comment lines: " + JSON.stringify(before.slice(-60)));
  const pts = (txt) => txt.split("\n").filter((l) => l.startsWith("// ink:")).join("|");
  await P.E("e.setDoc(a[0])", "other\ndoc");
  ok((await nInk()) === 0, "another text has no strokes");
  await P.E("e.setDoc(a[0])", before);
  ok(pts(await full()) === pts(before) && (await P.doc()) === before.split("\n// ink:")[0], "setDoc with ink lines restores the same strokes");
  // download and open through the real buttons
  await P.click("#m-file");
  const [dl] = await Promise.all([P.waitForEvent("download"), P.click("#b-export")]);
  const path = await dl.path();
  const file = readFileSync(path, "utf8");
  ok(file.includes("\n// ink:2 ") && file.split("\n").filter((l) => l.startsWith("// ink:")).length === 2, "Download .math has one // ink: line per stroke");
  await P.click("#m-file");
  await P.setInputFiles("#f-import", { name: "drawn.math", mimeType: "text/plain", buffer: Buffer.from(file) });
  await P.waitForTimeout(800);
  ok((await P.evaluate(() => window.__mathed.docs.info().name)) === "drawn" && (await nInk()) === 2 && !(await P.doc()).includes("// ink:"), "Open file restores the strokes and keeps the lines out of the text");
  ok(pts(await full()) === pts(file), "and the strokes are the same ones");
  // reload: localStorage keeps them
  await P.waitForTimeout(500);
  await P.reload(); await P.waitForFunction(() => window.__mathed?.loaded);
  ok((await nInk()) === 2, "after a reload the strokes are still there");
  await P.waitForTimeout(2500);
  await P.screenshot({ path: `${SHOTS}/draw-4-reloaded.png` });
  // share link
  await P.click("#b-share");
  const url = await P.inputValue("#sb-url");
  ok(url.includes("#d="), "share link made (" + url.length + " characters)");
  const ctx2 = await t.browser.newContext();
  const S = await ctx2.newPage();
  S.on("pageerror", (e) => t.errors.push(e.message));
  await S.addInitScript(() => localStorage.setItem("mathed-web:doc:welcome-seen", "1"));
  await S.goto(url); await S.waitForFunction(() => window.__mathed?.loaded);
  ok((await S.evaluate(() => window.__mathed.editor.getDocFull().split("\n").filter((l) => l.startsWith("// ink:")).length)) === 2, "opening the share link gives the strokes");
  ok(!(await S.evaluate(() => window.__mathed.editor.getDoc())).includes("ink:"), "and no ink text in the document");
  await ctx2.close();

  // ---- pen and finger ----
  await P.click("#b-draw");   // Draw off
  await P.E("e.setDoc('alpha\\nbeta\\ngamma')");
  await P.waitForTimeout(1500);
  const synth = (type, kind, x, y) => P.evaluate(([type, kind, x, y]) => {
    const sc = document.querySelector(".cm-scroller");
    const el = document.elementFromPoint(x, y);
    el.dispatchEvent(new PointerEvent(type, { pointerType: kind, pointerId: kind === "pen" ? 11 : 12, clientX: x, clientY: y, bubbles: true, cancelable: true, buttons: type === "pointerup" ? 0 : 1, button: 0, isPrimary: true }));
  }, [type, kind, x, y]);
  const gesture = async (kind) => { const b = await lineBox(2); await synth("pointerdown", kind, b.x + 30, b.y + 10); for (let i = 1; i <= 12; i++) await synth("pointermove", kind, b.x + 30 + i * 9, b.y + 10 + (i % 3) * 5); await synth("pointerup", kind, b.x + 140, b.y + 10); await P.waitForTimeout(100); };
  await gesture("pen");
  ok((await nInk()) === 1, "a pen draws even with Draw off");
  await gesture("touch");
  ok((await nInk()) === 1, "a finger does not draw with Draw off");
  await P.click("#b-draw");
  await gesture("touch");
  ok((await nInk()) === 1, "a finger does not draw with Draw on but the finger key off");
  await P.E("e.pressKey('ink')");
  ok(await P.evaluate(() => window.__mathed.inkState.finger && document.querySelector(".cm-scroller").classList.contains("ink-finger")), "the Ink key lets a finger draw (scroller takes touch-action none)");
  await gesture("touch");
  ok((await nInk()) === 2, "a finger draws with Draw on and the finger key on");
  await P.click("#m-view"); await P.click("#b-phone");
  await P.waitForTimeout(500);
  const key = await P.evaluate(() => { const k = [...document.querySelectorAll(".pk-key")].find((x) => x.dataset.k === "ink"); return k ? k.classList.contains("on") : null; });
  ok(key === true, "phone keyboard has an Ink key, shown pressed while the finger draws");
  await P.click(".pk-key[data-k=ink]");
  ok(!(await P.evaluate(() => window.__mathed.inkState.finger)), "pressing the Ink key turns finger drawing off");
  await P.screenshot({ path: `${SHOTS}/draw-5-phone.png` });

  // ---- smoothing: levels, numbers, corners, old and new encodings ----
  const b64d = (x) => [...Buffer.from(x.replace(/-/g, "+").replace(/_/g, "/"), "base64")];
  const unz = (n) => (n & 1 ? -(n + 1) / 2 : n / 2);
  const decode = (data, Q) => { const b = b64d(data), v = []; for (let i = 0; i < b.length;) { let x = 0, m = 1, c; do { c = b[i++]; x += (c & 127) * m; m *= 128; } while (c & 128 && i < b.length); v.push(unz(x)); } const o = []; let x = 0, y = 0; for (let i = 0; i + 1 < v.length; i += 2) { x += v[i]; y += v[i + 1]; o.push([x / Q, y / Q]); } return o; };
  const strokesOf = async () => (await inkLines()).map((l) => { const m = /^\/\/ ink:(\d+) (?:(b) )?(\S+)$/.exec(l); return { line: +m[1], bez: m[2] === "b", pts: decode(m[3], m[2] ? 64 : 32), len: m[3].length }; });
  const flat = (pts, bez) => { if (!bez) return pts; const o = [pts[0]]; for (let i = 0; i + 3 < pts.length; i += 3) for (let k = 1; k <= 12; k++) { const u = k / 12, s = 1 - u; const q = (c) => s * s * s * pts[i][c] + 3 * s * s * u * pts[i + 1][c] + 3 * s * u * u * pts[i + 2][c] + u * u * u * pts[i + 3][c]; o.push([q(0), q(1)]); } return o; };
  // heading changes between 0.05 em samples: the jitter shows up as the RMS of their differences
  const rough = (c) => { const r = [c[0]]; let a = 0; for (let i = 1; i < c.length; i++) { a += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]); if (a >= 0.05) { a = 0; r.push(c[i]); } } const t = []; for (let i = 2; i < r.length; i++) { let d = Math.atan2(r[i][1] - r[i - 1][1], r[i][0] - r[i - 1][0]) - Math.atan2(r[i - 1][1] - r[i - 2][1], r[i - 1][0] - r[i - 2][0]); while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; t.push(d); } let q = 0, n = 0; for (let i = 1; i < t.length; i++) { const dd = t[i] - t[i - 1]; q += dd * dd; n++; } return Math.sqrt(q / Math.max(1, n)); };
  let seed = 4242; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const draw = async (pts) => { await P.mouse.move(pts[0][0], pts[0][1]); await P.mouse.down(); for (const [x, y] of pts.slice(1)) await P.mouse.move(x, y); await P.mouse.up(); await P.waitForTimeout(80); };
  const jit = (pts, s = 1.1) => pts.map(([x, y]) => [x + s * gauss(), y + s * gauss()]);
  const circle = (cx, cy, r, n = 70) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(i / n * 6.6 - 1), cy + r * Math.sin(i / n * 6.6 - 1)]);
  const setLevel = async (v) => { await P.click("#b-settings"); await P.check(`input[name=smoothing][value=${v}]`); await P.click("#set-close"); };
  // default and persistence
  await P.click("#b-settings");
  ok((await P.isChecked("input[name=smoothing][value=smooth]")), "Settings has a Drawing smoothness row and Smooth is the default");
  await P.click("#set-close");
  const stored = (k) => P.evaluate((k) => localStorage.getItem(k), k);
  const rs = {};
  await P.E("e.setDoc(a[0])", Array.from({ length: 12 }, (_, i) => "x" + i).join("\n")); await P.waitForTimeout(2500);
  const lb = await P.evaluate(() => [...document.querySelectorAll(".cm-line")].map((l) => { const r = l.getBoundingClientRect(); return { y: r.top, h: r.height, x: r.left }; }));
  let row = 0;
  for (const lv of ["off", "light", "smooth", "strong"]) {
    await setLevel(lv);
    ok((await stored("mathed-web:doc:smoothing")) === lv, `level ${lv} is stored`);
    const y = lb[row].y + lb[row].h / 2; row += 2;
    seed = 999; await draw(jit(circle(400, y + 20, 50), 1.2));
    const sl = (await strokesOf()).at(-1);
    rs[lv] = { rough: rough(flat(sl.pts, sl.bez)), bez: sl.bez, n: sl.pts.length, len: sl.len };
    ok(sl.bez === (lv === "smooth" || lv === "strong"), `${lv}: saved as ${sl.bez ? "a Bezier chain" : "a point list"} (${sl.pts.length} points, ${sl.len} characters, roughness ${rs[lv].rough.toFixed(3)})`);
  }
  await P.reload(); await P.waitForFunction(() => window.__mathed?.loaded);
  ok((await stored("mathed-web:doc:smoothing")) === "strong", "the level survives a reload");
  await P.click("#b-settings"); ok(await P.isChecked("input[name=smoothing][value=strong]"), "and the panel shows it"); await P.click("#set-close");
  ok(rs.smooth.rough < rs.off.rough * 0.5, `Smooth cuts the jitter at least in half (roughness ${rs.off.rough.toFixed(3)} -> ${rs.smooth.rough.toFixed(3)})`);
  ok(rs.strong.rough <= rs.smooth.rough * 1.2 && rs.light.rough < rs.off.rough, `Strong is no rougher than Smooth, Light is smoother than Off (${rs.strong.rough.toFixed(3)}, ${rs.light.rough.toFixed(3)})`);
  ok(rs.smooth.len < rs.off.len * 0.7, `a fitted stroke is smaller to store (${rs.smooth.len} against ${rs.off.len} characters)`);
  // a sharp corner stays sharp, and the stroke ends where the pointer stopped
  await P.waitForTimeout(2000);
  await setLevel("smooth");
  const ya = (await P.evaluate(() => { const r = document.querySelectorAll(".cm-line")[9].getBoundingClientRect(); return r.top; })) + 5;
  const arrowPts = []; for (let i = 0; i <= 30; i++) arrowPts.push([200 + i * 6, ya + 40]); for (let i = 1; i <= 12; i++) arrowPts.push([380 - i * 5, ya + 40 - i * 3.5]);
  seed = 31; await draw(jit(arrowPts, 0.8));
  const ar = (await strokesOf()).at(-1);
  ok(ar.bez, "arrow drawn at Smooth is a Bezier chain");
  const ac = flat(ar.pts, ar.bez);
  const u = 1.35 * 17;   // px per em at zoom 1
  // the corner sits where x is largest
  let ti = 0; ac.forEach((p, i) => { if (p[0] > ac[ti][0]) ti = i; });
  const back = (i, d) => { let a = 0, j = i; while (j + d >= 0 && j + d < ac.length && a < 0.4) { a += Math.hypot(ac[j + d][0] - ac[j][0], ac[j + d][1] - ac[j][1]); j += d; } return ac[j]; };
  const A = back(ti, -1), Bp = back(ti, 1), T = ac[ti];
  const turn = Math.acos(((T[0] - A[0]) * (Bp[0] - T[0]) + (T[1] - A[1]) * (Bp[1] - T[1])) / (Math.hypot(T[0] - A[0], T[1] - A[1]) * Math.hypot(Bp[0] - T[0], Bp[1] - T[1]))) * 180 / Math.PI;
  ok(turn > 110, `the arrow tip stays sharp (turn ${turn.toFixed(0)} degrees; the drawn turn is 150)`);
  const last = ac.at(-1);
  const spanPx = (last[0] - ac[0][0]) * u;
  ok(Math.abs(spanPx - 120) < 3.5, `the stroke ends where the pointer was released (it spans ${spanPx.toFixed(1)} px, the pointer went 120)`);
  await P.screenshot({ path: `${SHOTS}/draw-6-levels.png` });
  // no double drawing: one path per stroke, nothing left of the live stroke
  const dbl = await P.evaluate(() => ({ paths: document.querySelectorAll(".ink-layer g path").length, svgs: document.querySelectorAll(".ink-layer").length, live: document.querySelector(".ink-live").getAttribute("d"), str: document.querySelector(".ink-string").getAttribute("d") }));
  ok(dbl.paths === (await nInk()) && dbl.svgs === 1 && !dbl.live && !dbl.str, "one path per stroke, one layer, no live stroke left behind: " + JSON.stringify(dbl));
  // round trip of the fitted strokes: download, open, share link
  const beforeText = await full();
  ok(/ink:\d+ b [A-Za-z0-9_-]+/.test(beforeText), "saved text has tagged Bezier lines");
  await P.click("#m-file");
  const [dl2] = await Promise.all([P.waitForEvent("download"), P.click("#b-export")]);
  const file2 = readFileSync(await dl2.path(), "utf8");
  await P.click("#m-file");
  await P.setInputFiles("#f-import", { name: "fitted.math", mimeType: "text/plain", buffer: Buffer.from(file2) });
  await P.waitForTimeout(800);
  ok((await inkLines()).join("|") === file2.split("\n").filter((l) => l.startsWith("// ink:")).join("|") && (await nInk()) === 5, "Open file gives the same fitted strokes back");
  const dBefore = await P.evaluate(() => [...document.querySelectorAll(".ink-layer g path")].map((p) => p.getAttribute("d")).join("|"));
  await P.click("#b-share");
  const url2 = await P.inputValue("#sb-url");
  const ctx3 = await t.browser.newContext();
  const S2 = await ctx3.newPage();
  S2.on("pageerror", (e) => t.errors.push(e.message));
  await S2.addInitScript(() => localStorage.setItem("mathed-web:doc:welcome-seen", "1"));
  await S2.goto(url2); await S2.waitForFunction(() => window.__mathed?.loaded);
  await S2.waitForTimeout(1500);
  const sharedLines = await S2.evaluate(() => window.__mathed.editor.getDocFull().split("\n").filter((l) => l.startsWith("// ink:")).join("|"));
  ok(sharedLines === (await inkLines()).join("|"), `the share link carries the fitted strokes unchanged (${url2.length} characters)`);
  const dShared = await S2.evaluate(() => [...document.querySelectorAll(".ink-layer g path")].map((p) => p.getAttribute("d")).join("|"));
  ok(dShared === dBefore && dShared.includes("C"), "and they draw exactly the same paths");
  await ctx3.close();
  // an old point-list line still loads, and draws a Catmull-Rom path
  const zz = (n) => (n < 0 ? -2 * n - 1 : 2 * n);
  const enc = (pts) => { const by = []; let px = 0, py = 0; for (const [x, y] of pts) { const X = Math.round(x * 32), Y = Math.round(y * 32); for (let v of [zz(X - px), zz(Y - py)]) { while (v >= 128) { by.push((v & 127) | 128); v = Math.floor(v / 128); } by.push(v); } px = X; py = Y; } return Buffer.from(by).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
  const oldLine = "// ink:2 " + enc([[0, 0.5], [0.5, 0.2], [1, 0.5], [1.5, 0.8], [2, 0.5]]);
  await P.E("e.setDoc(a[0])", "alpha\nbeta\n" + oldLine + "\n");
  await P.waitForTimeout(1000);
  const oldSt = (await strokesOf())[0];
  ok((await nInk()) === 1 && !oldSt.bez && oldSt.pts.length === 5, "an old // ink: point list still decodes (5 points)");
  const oldD = await P.evaluate(() => document.querySelector(".ink-layer g path").getAttribute("d"));
  ok(oldD.startsWith("M") && (oldD.match(/C/g) || []).length === 4, "and is drawn as before: " + oldD.slice(0, 50));
  ok((await full()).includes(oldLine), "it is saved back unchanged");
} catch (e) { console.log("FAIL exception", e); t.fails++; }
await t.done();
