// Shared by the newer tests: a private dev server, headless Chromium, a tiny ok().
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";

export async function start(port) {
  const server = spawn("nice", ["-n", "19", "bun", "run", "server.ts"], { env: { ...process.env, PORT: String(port) }, stdio: "pipe" });
  let up = false;
  server.stdout.on("data", (d) => { if (String(d).includes("mathed web on")) up = true; });
  for (let i = 0; i < 300 && !up; i++) await new Promise((r) => setTimeout(r, 200));
  if (!up) { server.kill(); throw new Error("test server did not start"); }
  const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });
  const t = { fails: 0, port, server, browser, errors: [] };
  t.ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) t.fails++; };
  /** A page with storage preset (once per context, so reloads keep what the page saved). */
  t.page = async (store = {}, { viewport = { width: 1100, height: 800 }, init = true, ctxOpts = {} } = {}) => {
    const ctx = await browser.newContext({ viewport, ...ctxOpts });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => t.errors.push(e.message));
    await page.addInitScript(([store, init]) => {
      if (sessionStorage.getItem("__init")) return;
      sessionStorage.setItem("__init", "1");
      if (init) { localStorage.setItem("mathed-web:doc:welcome-seen", "1"); localStorage.setItem("mathed-web:doc:theme", "dark"); localStorage.setItem("mathed-web:doc:keys", "home"); localStorage.setItem("mathed-web:doc:draw", "1"); }
      for (const [k, v] of Object.entries(store)) localStorage.setItem(k, v);
    }, [store, init]);
    await page.goto(`http://localhost:${port}/`);
    await page.waitForFunction(() => window.__mathed?.loaded);
    page.E = (f, ...a) => page.evaluate(([f, a]) => (new Function("e", "a", f))(window.__mathed.editor, a), [f, a]);
    page.doc = () => page.E("return e.getDoc()");
    page.head = () => page.E("return e.view.state.selection.main.head");
    page.reset = async (t, pos = 0) => { await page.E("e.setDoc(a[0])", t); await page.click(".cm-content", { position: { x: 5, y: 5 } }).catch(() => {}); await page.E("e.view.dispatch({selection:{anchor:a[0]}}); e.view.focus()", pos); };
    return page;
  };
  t.done = async () => {
    t.ok(t.errors.length === 0, "no page errors" + (t.errors.length ? ": " + t.errors[0] : ""));
    await browser.close(); server.kill();
    console.log(t.fails ? `${t.fails} FAILED` : "all passed");
    process.exit(t.fails ? 1 : 0);
  };
  return t;
}
