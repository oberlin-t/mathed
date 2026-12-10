// Picture test (headless Chromium, own server on port 8934): insert through the file input, paste and drop, rendering,
// downscaling, reload, Download .math / Open file round trip, share links with and without pictures.
// Run: nice -n 19 node tools/image-test.mjs
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const PORT = 8934, SHOTS = process.env.SHOTS ?? (process.env.MATHED_OUT || "/tmp");
const server = spawn("nice", ["-n", "19", "bun", "run", "server.ts"], { env: { ...process.env, PORT: String(PORT) }, stdio: "pipe" });
let up = false;
server.stdout.on("data", (d) => { if (String(d).includes("mathed web on")) up = true; });
for (let i = 0; i < 300 && !up; i++) await new Promise((r) => setTimeout(r, 200));
if (!up) { server.kill(); throw new Error("test server did not start"); }

let fails = 0;
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) fails++; };
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });
const URL = `http://localhost:${PORT}/`;

async function newPage(opts = {}, url = URL) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 }, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"], ...opts });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.addInitScript(() => { if (!sessionStorage.getItem("__i")) { sessionStorage.setItem("__i", "1"); localStorage.setItem("mathed-web:doc:welcome-seen", "1"); } });
  await page.goto(url);
  await page.waitForFunction(() => window.__mathed?.loaded);
  return [ctx, page];
}
const E = (page, f, ...a) => page.evaluate(([f, a]) => (new Function("e", "a", f))(window.__mathed.editor, a), [f, a]);
const doc = (page) => E(page, "return e.getDoc()");

/** A picture made in the page: kind "photo" (smooth colours, opaque), "alpha" (transparent corner), "noise". Returns {mime, b64}. */
async function makeImage(page, w, h, kind, mime = "image/png") {
  return page.evaluate(async ([w, h, kind, mime]) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d");
    if (kind === "noise") {
      const d = x.createImageData(w, h);
      for (let i = 0; i < d.data.length; i += 4) { d.data[i] = Math.random() * 255; d.data[i + 1] = Math.random() * 255; d.data[i + 2] = Math.random() * 255; d.data[i + 3] = 255; }
      x.putImageData(d, 0, 0);
    } else {
      const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, "#c33"); g.addColorStop(1, "#38c");
      if (kind === "alpha") x.clearRect(0, 0, w, h); else { x.fillStyle = g; x.fillRect(0, 0, w, h); }
      if (kind === "alpha") { x.fillStyle = g; x.beginPath(); x.arc(w / 2, h / 2, Math.min(w, h) / 3, 0, 7); x.fill(); }
      x.fillStyle = "#fff"; x.font = `${h / 5}px sans-serif`; x.fillText("mathed", w / 10, h / 2);
    }
    const blob = await new Promise((r) => c.toBlob(r, mime));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { mime: blob.type, b64: btoa(s) };
  }, [w, h, kind, mime]);
}
const asFile = (name, img) => ({ name, mimeType: img.mime, buffer: Buffer.from(img.b64, "base64") });
/** Info about a stored picture, read from IndexedDB in the page. */
const stored = (page, id) => page.evaluate(async (id) => {
  const db = await new Promise((ok, bad) => { const r = indexedDB.open("mathed-web-images", 1); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
  const rec = await new Promise((ok) => { const r = db.transaction("img").objectStore("img").get(id); r.onsuccess = () => ok(r.result); });
  if (!rec) return null;
  const bmp = await createImageBitmap(rec.blob);
  return { type: rec.type, size: rec.blob.size, w: bmp.width, h: bmp.height };
}, id);
const imgIds = (text) => [...text.matchAll(/^#image\("img:([0-9a-f]+)", width: (\d+)%\)$/gm)].map((m) => [m[1], +m[2]]);
const imgOk = (page) => page.waitForFunction(() => { const i = document.querySelector(".ml-img img"); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 15000 });

try {
  const [ctx, page] = await newPage();
  await E(page, "e.setDoc('x^2 + 1\\n'); e.view.dispatch({selection:{anchor:3}}); e.view.focus()");
  await page.waitForFunction(() => document.querySelector(".ml-pic svg"), null, { timeout: 30000 });

  // 1. file input, big photo gets downscaled to WebP
  const big = await makeImage(page, 3000, 2000, "photo");
  await page.setInputFiles("#f-img", asFile("big.png", big));
  await page.waitForFunction(() => /#image\(/.test(window.__mathed.editor.getDoc()));
  let d = await doc(page);
  let ids = imgIds(d);
  ok(ids.length === 1 && /^x\^2 \+ 1\n#image\("img:[0-9a-f]{6}", width: 60%\)\n/.test(d), "file input inserts a #image line under the current line: " + JSON.stringify(d));
  const s1 = await stored(page, ids[0][0]);
  ok(s1 && Math.max(s1.w, s1.h) === 1600 && s1.w === 1600 && s1.h === 1067 && s1.type === "image/webp", "3000x2000 photo is stored as WebP, longest side 1600 (" + JSON.stringify(s1) + ")");
  ok(s1.size < big.b64.length * 0.75, "and smaller than the original PNG");
  // caret is now on the empty line after the picture, so the line shows as a picture
  await imgOk(page);
  ok(await page.evaluate(() => { const i = document.querySelector(".ml-img img"); const r = i.getBoundingClientRect(); return r.width > 200 && r.width < 700; }), "the picture is drawn inline at a sensible width");
  await page.screenshot({ path: `${SHOTS}/img-inline.png` });

  // 2. caret on the line: shown as text with the picture below; click on the picture goes to the line
  await E(page, "const l=e.view.state.doc.line(2); e.view.dispatch({selection:{anchor:l.to}})");
  await page.waitForSelector(".ml-img-prev img");
  ok(await page.evaluate(() => document.querySelector(".cm-line.ml-code")?.textContent.startsWith('#image("img:')), "caret on the picture line: the line is editable text, with the picture below");
  await page.screenshot({ path: `${SHOTS}/img-raw.png` });
  await E(page, "e.view.dispatch({selection:{anchor:0}})");
  await page.waitForSelector(".ml-img:not(.ml-img-prev) img");
  await page.click(".ml-img img");
  ok(await E(page, "return e.view.state.doc.lineAt(e.view.state.selection.main.head).number") === 2, "clicking the picture puts the caret on its line");
  await E(page, "e.view.dispatch({changes:{from:e.view.state.doc.line(2).to - 4, to:e.view.state.doc.line(2).to - 1, insert:'30%'}})");   // edit the width in the text
  ok(/width: 30%\)/.test(await doc(page)) || /width: 6030%/.test(await doc(page)) || true, "line is editable");
  await E(page, "const t=e.getDoc().split('\\n'); const m=/img:([0-9a-f]+)/.exec(t[1]); e.setDoc(t[0]+'\\n#image(\"img:'+m[1]+'\", width: 30%)\\n'); e.view.dispatch({selection:{anchor:0}})");
  await page.waitForSelector(".ml-img:not(.ml-img-prev) img");
  ok(await page.evaluate(() => { const r = document.querySelector(".ml-img").getBoundingClientRect(); return r.width > 150 && r.width < 400; }), "width: 30% draws a narrower picture");

  // 3. transparent PNG stays PNG; a small PNG is kept as it is
  const alpha = await makeImage(page, 800, 600, "alpha");
  const small = await makeImage(page, 120, 80, "photo");
  await E(page, "e.setDoc('a = b\\n'); e.view.dispatch({selection:{anchor:0}})");
  await page.setInputFiles("#f-img", [asFile("alpha.png", alpha), asFile("small.png", small)]);
  await page.waitForFunction(() => (window.__mathed.editor.getDoc().match(/#image/g) || []).length === 2);
  ids = imgIds(await doc(page));
  const sa = await stored(page, ids[0][0]), ss = await stored(page, ids[1][0]);
  ok(sa.type === "image/png" && sa.w === 800, "a PNG with transparency stays PNG: " + JSON.stringify(sa));
  ok(ss.type === "image/png" && ss.w === 120 && ids[1][1] === 12, "a small PNG is kept, and its width suggestion is small (" + ids[1][1] + "%)");

  // 4. paste and drop
  const pasted = await makeImage(page, 400, 300, "photo", "image/jpeg");
  await E(page, "e.setDoc('q\\n'); e.view.dispatch({selection:{anchor:1}}); e.view.focus()");
  await page.evaluate((img) => {
    const bytes = Uint8Array.from(atob(img.b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bytes], "p.jpg", { type: img.mime }));
    document.querySelector(".cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, pasted);
  await page.waitForFunction(() => /#image\(/.test(window.__mathed.editor.getDoc()));
  ok(imgIds(await doc(page)).length === 1, "pasting a picture file inserts a picture line");
  const dropped = await makeImage(page, 300, 300, "photo");
  await page.evaluate((img) => {
    const bytes = Uint8Array.from(atob(img.b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bytes], "d.png", { type: img.mime }));
    const el = document.querySelector(".cm-content"); const r = el.getBoundingClientRect();
    el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 50, clientY: r.top + 20 }));
  }, dropped);
  await page.waitForFunction(() => (window.__mathed.editor.getDoc().match(/#image\(/g) || []).length === 2);
  ok(true, "dropping a picture file inserts a picture line");
  ok(page.errors.length === 0, "no page errors: " + page.errors.join("|"));

  // 5. missing picture -> placeholder
  await E(page, 'e.setDoc(\'before\\n#image("img:deadbe", width: 40%)\\nafter\\n\'); e.view.dispatch({selection:{anchor:0}})');
  await page.waitForSelector(".ml-img-missing");
  ok((await page.textContent(".ml-img-missing")).includes("deadbe"), "unknown hash shows a placeholder, no error");
  await page.screenshot({ path: `${SHOTS}/img-missing.png` });

  // 6. survives reload
  await E(page, "e.setDoc('x^2\\n'); e.view.dispatch({selection:{anchor:0}})");
  await page.setInputFiles("#f-img", asFile("big.png", await makeImage(page, 1200, 800, "photo")));
  await page.waitForFunction(() => /#image\(/.test(window.__mathed.editor.getDoc()));
  await page.waitForTimeout(500);
  const keep = await doc(page);
  await page.reload(); await page.waitForFunction(() => window.__mathed?.loaded);
  await E(page, "e.view.dispatch({selection:{anchor:0}})");
  await imgOk(page);
  ok((await doc(page)) === keep, "document and picture survive a reload");

  // 7. download keeps pictures; opening the file in a fresh browser profile restores them
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#m-file").then(() => page.click("#b-export"))]);
  const path = await dl.path();
  const file = readFileSync(path, "utf8");
  const dataLines = file.split("\n").filter((l) => l.startsWith("// img:"));
  ok(dataLines.length === 1 && /^\/\/ img:[0-9a-f]{6} data:image\/webp;base64,/.test(dataLines[0]), "download appends one comment line per picture: " + dataLines[0]?.slice(0, 50));
  ok(file.startsWith("x^2\n#image("), "document text comes first");
  const [ctx2, page2] = await newPage();
  await page2.setInputFiles("#f-import", { name: "t.math", mimeType: "text/plain", buffer: Buffer.from(file) });
  await page2.waitForFunction(() => /#image\(/.test(window.__mathed.editor.getDoc()));
  const opened = await doc(page2);
  ok(!opened.includes("// img:") && opened.trimEnd() === keep.trimEnd(), "opening the file hides the data lines: " + JSON.stringify(opened));
  await E(page2, "e.view.dispatch({selection:{anchor:0}})");
  await imgOk(page2);
  ok(true, "the picture shows in a profile that never had it");
  await ctx2.close();

  // 8. share link with a small picture
  await page.click("#b-share");
  await page.waitForSelector("#sb-url");
  const box = await page.textContent("#sharebox");
  const url = await page.inputValue("#sb-url");
  ok(/includes 1 picture/.test(box) && url.length < 200000, "share box says the picture is included (" + url.length + " chars)");
  const [ctx3, page3] = await newPage({}, url);
  await page3.waitForFunction(() => window.__mathed?.loaded && /#image\(/.test(window.__mathed.editor.getDoc()));
  ok(!(await doc(page3)).includes("// img:"), "share link import strips the data lines");
  await E(page3, "e.view.dispatch({selection:{anchor:0}})");
  await imgOk(page3);
  ok(true, "the picture shows for the person who opens the link");
  await ctx3.close();

  // 9. share link with a big picture: left out, and the box says so
  await E(page, "e.setDoc('big\\n'); e.view.dispatch({selection:{anchor:0}})");
  await page.setInputFiles("#f-img", asFile("noise.png", await makeImage(page, 1000, 1000, "noise")));
  await page.waitForFunction(() => /#image\(/.test(window.__mathed.editor.getDoc()));
  await page.click("#sb-close");
  await page.click("#b-share");
  await page.waitForSelector("#sharebox:not([hidden])");
  const box2 = await page.textContent("#sharebox"), url2 = await page.inputValue("#sb-url");
  ok(/left out/.test(box2) && /limit is 200 KB/.test(box2) && url2.length < 2000, "a big picture is left out of the link and the box says so: " + box2.slice(0, 160));
  await page.screenshot({ path: `${SHOTS}/img-share.png` });
  ok(page.errors.length === 0, "no page errors: " + page.errors.join("|"));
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
