// Regression checks for the security, robustness and editor fixes (headless Chromium, own server on port 8982).
// Run: nice -n 19 node tools/regress-test.mjs        (it needs no network: OpenRouter is mocked, Pyodide is served from here)
import { start } from "./lib.mjs";
import fs from "node:fs";

const PORT = 8982, SHOTS = process.env.SHOTS ?? (process.env.MATHED_OUT || "/tmp");
const t = await start(PORT);
const ok = t.ok;
const csp = [], foreign = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (s) => Buffer.from(s).toString("base64");

/** A page like lib's t.page, plus: CSP violations and requests to other hosts are collected. */
async function pg(store = {}, opts = {}) {
  const page = await t.page(store, opts);
  return page;
}
async function watch(ctx) {
  await ctx.addInitScript(() => { window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI)); });
  ctx.on("request", (r) => { const u = new URL(r.url()); if (!/^(localhost|127\.0\.0\.1)$/.test(u.hostname) && u.protocol.startsWith("http")) foreign.push(u.host); });
}
const origPage = t.page;
t.page = async (store = {}, o = {}) => {
  // register the watchers on a fresh context before the page loads
  const ctx = await t.browser.newContext({ viewport: o.viewport ?? { width: 1100, height: 800 }, ...(o.ctxOpts ?? {}) });
  await watch(ctx);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => { t.errors.push(e.message); page.errors.push(e.message); });
  page.on("console", (m) => { if (/Content.Security.Policy/i.test(m.text())) csp.push(m.text() + " @ " + ((m.location().url || "") + ":" + m.location().lineNumber) + " " + (global.__phase ?? "")); });
  if (!o.noInit) await page.addInitScript(([store, init]) => {
    if (sessionStorage.getItem("__init")) return;
    sessionStorage.setItem("__init", "1");
    if (init) { localStorage.setItem("mathed-web:doc:welcome-seen", "1"); localStorage.setItem("mathed-web:doc:theme", "dark"); localStorage.setItem("mathed-web:doc:keys", "home"); localStorage.setItem("mathed-web:doc:draw", "1"); }
    for (const [k, v] of Object.entries(store)) localStorage.setItem(k, v);
  }, [store, o.init !== false]);
  if (o.before) await o.before(page, ctx);
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => window.__mathed?.loaded);
  page.E = (f, ...a) => page.evaluate(([f, a]) => (new Function("e", "a", f))(window.__mathed.editor, a), [f, a]);
  page.doc = () => page.E("return e.getDoc()");
  page.head = () => page.E("return e.view.state.selection.main.head");
  page.reset = async (txt, pos = 0) => { await page.E("e.setDoc(a[0])", txt); await page.click(".cm-content", { position: { x: 5, y: 5 } }).catch(() => {}); await page.E("e.view.dispatch({selection:{anchor:a[0]}}); e.view.focus()", pos); };
  page.docs = () => page.evaluate(() => window.__mathed.docs.list.map((d) => d.name));
  page.ctx = ctx;
  return page;
};
const rendered = (p, n = 1) => p.waitForFunction((n) => document.querySelectorAll(".ml-pic svg").length >= n, n, { timeout: 60000 });

try {
  // ===== A1: pictures can not carry script =====
  {
    const P = await t.page();
    await rendered(P).catch(() => {});
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/><script>document.title="PWNED"</script></svg>`;
    const evil = (mime) => `hello\n#image("img:abcdef", width: 30%)\nbye\n// img:abcdef data:image/${mime};base64,${b64(svg)}\n`;
    for (const mime of ["svg+xml", "png"]) {
      fs.writeFileSync((process.env.MATHED_OUT || "/tmp") + "/evil-" + mime.slice(0, 3) + ".math", evil(mime));
      await P.setInputFiles("#f-import", (process.env.MATHED_OUT || "/tmp") + "/evil-" + mime.slice(0, 3) + ".math");
      await P.waitForFunction(() => window.__mathed.editor.getDoc().includes("hello"));
      await sleep(400);
      ok((await P.doc()) === "hello\n#image(\"img:abcdef\", width: 30%)\nbye", `file with an SVG labelled ${mime}: the picture line is dropped, text has no trailing newline`);
      ok((await P.$$(".ml-img img")).length === 0 && (await P.evaluate(async () => (await window.__mathed.images.getImage("abcdef")) === null)), `file with an SVG labelled ${mime}: nothing is stored, the placeholder shows`);
    }
    // an SVG picked with Insert picture becomes a PNG
    fs.writeFileSync((process.env.MATHED_OUT || "/tmp") + "/ok.svg", `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="blue"/></svg>`);
    await P.reset("");
    await P.setInputFiles("#f-img", (process.env.MATHED_OUT || "/tmp") + "/ok.svg");
    await P.waitForSelector(".ml-img img", { timeout: 10000 });
    const info = await P.evaluate(async () => {
      const m = /img:([0-9a-f]+)/.exec(window.__mathed.editor.getDoc());
      const r = await window.__mathed.images.getImage(m[1]);
      const b = new Uint8Array(await r.blob.arrayBuffer());
      return { type: r.blob.type, magic: [...b.slice(0, 4)] };
    });
    ok(info.type === "image/png" && info.magic[1] === 0x50, "an SVG inserted from a file is rasterized: stored as image/png with PNG bytes " + JSON.stringify(info));
    // the stored record is only trusted when its bytes are a picture
    const full = await P.evaluate(async () => (await window.__mathed.images.withImages(window.__mathed.editor.getDoc())).text);
    ok(/data:image\/png;base64,/.test(full), "download text carries a PNG data line");
    const rt = await P.evaluate(async (full) => { const x = await window.__mathed.images.extractImages(full); return { text: x.text, doc: window.__mathed.editor.getDoc(), n: x.count }; }, full);
    ok(rt.text === rt.doc && rt.n === 1, "withImages then extractImages gives the text back exactly (no added newline)");
    await P.ctx.close();
  }

  // ===== A3 sanitize, A4 escaping, B4 index checks, CSP meta =====
  {
    const P = await t.page({
      "mathed-web:doc:index": '[null,{"id":"0"},{"id":5,"name":"x"},{"id":"0\\"><img src=x onerror=window.__x=1>","name":"<img src=x onerror=window.__x=2>"},{"id":"7","name":"<img src=x onerror=window.__x=3>"}]',
      "mathed-web:doc": "t", "mathed-web:doc:d:7": "seven",
      "mathed-web:doc:ai-models": '{"t":' + Date.now() + ',"list":[{"id":5},null,{"id":"a/b","name":"<img src=x onerror=window.__x=4>","ctx":1,"pIn":1,"pOut":1,"tools":true}]}',
    });
    const list = await P.evaluate(() => window.__mathed.docs.list);
    ok(JSON.stringify(list) === '[{"id":"0","name":"Untitled"},{"id":"7","name":"<img src=x onerror=window.__x=3>"}]', "a damaged document index is repaired entry by entry: " + JSON.stringify(list));
    await P.click("#b-docs");
    ok(await P.evaluate(() => window.__x === undefined) && (await P.evaluate(() => document.querySelectorAll("#docmenu img").length)) === 0, "document names and ids are escaped in the menu");
    await P.click("#b-settings"); await P.click("#set-model"); await P.waitForSelector("#set-models .mrow", { timeout: 5000 }).catch(() => {});
    ok(await P.evaluate(() => window.__x === undefined && document.querySelectorAll("#set-models img").length === 0), "the model list cache is validated and escaped");
    const cspBefore = csp.length;   // the parser logs a CSP note for handler attributes in hostile input, though nothing runs
    const san = await P.evaluate(() => window.__mathed.sanitizeSvg('<svg viewBox="0 0 1 1" xmlns:xlink="http://www.w3.org/1999/xlink"><defs><g id="g1"><path d="M0 0"/></g></defs><a xlink:href="javascript:alert(1)" href="https://evil.example/"><text onclick="x()">t</text></a><script>alert(1)</script><foreignObject><div>x</div></foreignObject><use xlink:href="#g1" onload="y()"/><style>*{}</style></svg>'));
    await sleep(100); csp.length = cspBefore;
    ok(!/<a[ >]|script|foreignObject|onclick|onload|javascript|evil\.example|<style/i.test(san) && /<use[^>]*xlink:href="#g1"/.test(san) && san.includes("<text"), "typst SVG is sanitized: links unwrapped, script/foreignObject/handlers gone, #fragment hrefs kept: " + san.slice(0, 160));
    ok(await P.evaluate(() => (document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? "").includes("object-src 'none'")), "index.html carries a Content-Security-Policy");
    ok(await P.evaluate(() => !document.querySelector("script:not([src])")), "no inline script in the page");
    await P.ctx.close();
  }

  // ===== A2: the sympy tool is a whitelist, Pyodide is served from here =====
  {
    const bodies = [];
    let round = 0;
    const P = await t.page({}, { before: async (page) => {
      await page.route("https://openrouter.ai/api/v1/chat/completions", async (r) => {
        const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
        if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
        const b = JSON.parse(r.request().postData()); bodies.push(b);
        if (b.messages.at(-1).role === "tool") return r.fulfill({ json: { choices: [{ message: { role: "assistant", content: "x" } }] }, headers: cors });
        const expr = [`[c for c in ().__class__.__base__.__subclasses__()][0]`, `x.__class__`, `simplify(x**2 - y**2) + factor(x**2-1)`][round++] ?? "1";
        r.fulfill({ json: { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "c" + round, type: "function", function: { name: "sympy", arguments: JSON.stringify({ expr }) } }] } }] }, headers: cors });
      });
    } });
    await P.evaluate(() => sessionStorage.setItem("mathed-web:doc:openrouter-key", "sk-or-test"));
    const results = [];
    for (let i = 0; i < 3; i++) {
      bodies.length = 0;
      await P.evaluate(() => { const e = window.__mathed.editor; e.setDoc("x^2+x^2"); e.runCommand("simplify"); });
      await P.waitForFunction(() => /Insert below|failed|could not/i.test(document.getElementById("aipanel").textContent), null, { timeout: 120000 });
      results.push(bodies.flatMap((b) => b.messages.filter((m) => m.role === "tool").map((m) => m.content))[0]);
      await P.keyboard.press("Escape");
    }
    ok(/^error: ValueError: ListComp is not allowed/.test(results[0] ?? ""), "list comprehension escape (hunt b17) is refused: " + results[0]);
    ok(/attribute not allowed: __class__/.test(results[1] ?? ""), "attribute access to dunders is refused: " + results[1]);
    ok(/\(x - 1\)\*\(x \+ 1\)/.test(results[2] ?? ""), "ordinary sympy still works: " + results[2]);
    ok(!foreign.some((h) => /jsdelivr|cdn|pyodide/.test(h)), "no request went to a CDN (Pyodide, SymPy and mpmath come from this site): " + [...new Set(foreign)].join(","));
    await P.ctx.close();
  }

  // ===== B1: formulas render with the CDN blocked =====
  {
    const hits = [];
    const P = await t.page({}, { before: async (page) => { await page.route(/jsdelivr|unpkg|cdnjs/, (r) => { hits.push(r.request().url()); r.abort(); }); } });
    await P.reset("x^2 + alpha");
    await rendered(P);
    ok(hits.length === 0, "typst does not ask a CDN for fonts (" + hits.length + " requests), and a formula is drawn");
    await P.ctx.close();
  }

  // ===== B2: storage full =====
  {
    const P = await t.page();
    await P.reset("");
    await P.evaluate(() => { Storage.prototype.setItem = function () { throw new DOMException("full", "QuotaExceededError"); }; });
    await P.keyboard.type("abc def");
    await sleep(900);
    ok(await P.isVisible("#storebar") && (await P.textContent("#storebar")).includes("full") && await P.isVisible("#sb-dl"), "storage full: a warning bar with Download .math appears");
    ok((await P.doc()) === "abc def" && P.errors.length === 0, "storage full: the text stays in the editor, no error");
    await P.click("#b-docs"); await P.click("#dm-new");
    ok((await P.docs()).length === 2 && (await P.textContent("#docname")) === "Untitled", "storage full: New still makes a consistent document");
    const [dl] = await Promise.all([P.waitForEvent("download"), P.click("#sb-dl")]);
    ok(dl.suggestedFilename().endsWith(".math"), "the bar's button downloads a .math file");
    await P.ctx.close();
  }

  // ===== B7: storage blocked =====
  {
    const P = await t.page({}, { noInit: true, init: false, before: async (page) => {
      await page.addInitScript(() => { for (const n of ["localStorage", "sessionStorage"]) Object.defineProperty(window, n, { get() { throw new DOMException("denied", "SecurityError"); } }); });
    } });
    await P.reset("");
    await P.keyboard.type("x^2");
    ok((await P.doc()) === "x^(2)" && P.errors.length === 0, "storage blocked: the app loads and typing works " + JSON.stringify([await P.doc(), P.errors]));
    ok(await P.isVisible("#storebar") && /not saved/.test(await P.textContent("#storebar")), "storage blocked: one notice says documents are not saved");
    await P.ctx.close();
  }

  // ===== B3: two tabs =====
  {
    const A = await t.page();
    const ctx = A.ctx;
    const B = await ctx.newPage();
    await B.goto(`http://localhost:${PORT}/`); await B.waitForFunction(() => window.__mathed?.loaded);
    await A.E("e.setDoc('from tab A')"); await sleep(700);
    await B.waitForFunction(() => window.__mathed.editor.getDoc() === "from tab A", null, { timeout: 5000 }).catch(() => {});
    ok((await B.evaluate(() => window.__mathed.editor.getDoc())) === "from tab A", "an untouched tab picks up the other tab's edit");
    // both change: B has unsaved typing when A saves
    await B.evaluate(() => {
      const e = window.__mathed.editor; e.view.dispatch({ changes: { from: 0, insert: "B " } });
      // the other tab's save arrives while this tab still has unsaved typing
      window.dispatchEvent(new StorageEvent("storage", { key: "mathed-web:doc", newValue: "A again", storageArea: localStorage }));
    });
    await sleep(500);
    const names = await B.evaluate(() => window.__mathed.docs.list.map((d) => d.name));
    const bdoc = await B.evaluate(() => window.__mathed.editor.getDoc());
    ok(bdoc === "B from tab A" && names.some((n) => /\(other tab\)$/.test(n)), "both changed: this tab keeps its text and the other version becomes a document: " + JSON.stringify([bdoc, names]));
    // index merge
    await A.click("#b-docs"); await A.click("#dm-new"); await A.evaluate(() => window.__mathed.docs.rename(window.__mathed.docs.active, "docFromA"));
    await B.evaluate(() => { const d = window.__mathed.docs; const id = d.create("docFromB", ""); });
    await sleep(300);
    const idx = await A.evaluate(() => JSON.parse(localStorage.getItem("mathed-web:doc:index")).map((d) => d.name));
    ok(idx.includes("docFromA") && idx.includes("docFromB"), "two tabs creating documents do not lose each other's: " + JSON.stringify(idx));
    await ctx.close();
  }

  // ===== B6 demo, B9 drop, B10 hash links, B12 names =====
  {
    const P = await t.page();
    await P.reset("my text");
    await P.click("#m-file"); await P.click("#b-demo");
    ok((await P.docs()).length === 2 && (await P.evaluate(() => window.__mathed.docs.read("0"))) === "my text", "File > Demo text opens a new document and keeps the old one");
    // drop a .math file
    await P.evaluate(() => {
      const dt = new DataTransfer(); dt.items.add(new File(["x^2\ny"], "dropped.math", { type: "" }));
      document.querySelector(".cm-content").dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await P.waitForFunction(() => window.__mathed.docs.list.some((d) => d.name === "dropped"));
    ok((await P.doc()) === "x^2\ny" && (await P.textContent("#docname")) === "dropped", "a dropped .math file opens as a new document, not as raw text");
    // share link in an open tab, twice; trailing %20; over the cap
    const enc = await P.evaluate(() => window.__mathed.share.encodeDoc("shared one\nx^2"));
    const n0 = (await P.docs()).length;
    await P.evaluate((e) => { location.hash = "#d=" + e + "%20"; }, enc);
    await P.waitForFunction((n) => window.__mathed.docs.list.length === n + 1, n0);
    ok((await P.doc()) === "shared one\nx^2", "a #d= link opened in an already-open tab imports (hashchange), trailing %20 ignored");
    await P.reset("other");
    await P.evaluate((e) => { location.hash = "#d=" + e; }, enc);
    await sleep(800);
    ok((await P.docs()).length === n0 + 1 && /^Shared /.test(await P.textContent("#docname")), "the same link twice reuses the imported document");
    const big = await P.evaluate(() => window.__mathed.share.encodeDoc("a".repeat(6_000_000)));
    await P.evaluate((e) => { location.hash = "#d=" + e; }, big);
    await P.waitForFunction(() => /too large/.test(document.getElementById("sharebox").textContent), null, { timeout: 15000 });
    ok(true, "a link that inflates past 5 MB is refused with a clear message");
    // file name keeps unicode
    await P.evaluate(() => { window.__mathed.docs.rename(window.__mathed.docs.active, "Übung ∑: 1/2?"); document.getElementById("docname").textContent = "x"; });
    const [dl] = await Promise.all([P.waitForEvent("download"), P.evaluate(() => document.getElementById("b-export").click())]);
    ok(dl.suggestedFilename() === "Übung ∑_ 1_2.math", "download name keeps Unicode letters: " + dl.suggestedFilename());
    await P.ctx.close();
  }

  // ===== B8: the sympy worker retries and recovers =====
  {
    const P = await t.page();
    let block = true;
    await P.route(/\/pyodide\//, (r) => (block ? r.abort() : r.continue()));
    const r1 = await P.evaluate(async () => { try { return await window.__mathed.sympy.run("x+x"); } catch (e) { return "threw " + e.message; } });
    ok(/threw|error/.test(r1), "worker load failure is reported, not hung: " + String(r1).slice(0, 80));
    block = false;
    const r2 = await P.evaluate(async () => window.__mathed.sympy.run("x+x"));
    ok(r2 === "2*x", "after the failure the next call loads again and works: " + r2);
    await P.ctx.close();
  }
  console.log("-- part 1 done");
} catch (e) { console.log("FAIL exception", e); t.fails++; }
globalThis.__t = t; globalThis.__csp = csp; globalThis.__pg = t.page;
const part2 = fs.existsSync(new URL("./regress-part2.mjs", import.meta.url)) ? await import("./regress-part2.mjs") : null;
if (part2) await part2.run(t, csp);
ok(csp.length === 0, "no Content-Security-Policy violation was logged in any page" + (csp.length ? ": " + csp[0].split(" @ ")[1] : ""));
await t.done();
