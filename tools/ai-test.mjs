// AI test (headless Chromium, own server on port 8934): OpenRouter is mocked with route interception, so no key and no
// money is involved. The sympy tool calls really run in Pyodide, which is served from this site (public/pyodide), so the test needs no network.
// Run: nice -n 19 node tools/ai-test.mjs
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";

const PORT = 8934, SHOTS = process.env.SHOTS ?? (process.env.MATHED_OUT || "/tmp");
const server = spawn("nice", ["-n", "19", "bun", "run", "server.ts"], { env: { ...process.env, PORT: String(PORT) }, stdio: "pipe" });
let up = false;
server.stdout.on("data", (d) => { if (String(d).includes("mathed web on")) up = true; });
for (let i = 0; i < 300 && !up; i++) await new Promise((r) => setTimeout(r, 200));
if (!up) { server.kill(); throw new Error("test server did not start"); }

let fails = 0;
const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) fails++; };
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });

const MODELS = { data: [
  { id: "openai/gpt-6-luna", name: "OpenAI: GPT-6 Luna", context_length: 1050000, pricing: { prompt: "0.0000001", completion: "0.0000005" }, supported_parameters: ["tools", "reasoning"] },
  { id: "anthropic/claude-sonnet-4", name: "Anthropic: Claude Sonnet 4", context_length: 200000, pricing: { prompt: "0.000003", completion: "0.000015" }, supported_parameters: ["tools"] },
  { id: "anthropic/claude-sonnet-5.5", name: "Anthropic: Claude Sonnet 5.5", context_length: 1000000, pricing: { prompt: "0.000002", completion: "0.00001" }, supported_parameters: ["tools"] },
  { id: "anthropic/claude-sonnet-5.5:batch", name: "Anthropic: Claude Sonnet 5.5 (batch)", context_length: 1000000, pricing: { prompt: "0.000001", completion: "0.000005" }, supported_parameters: ["tools"] },
  { id: "vendor/no-tools-model", name: "Vendor: Talker", context_length: 8192, pricing: { prompt: "0", completion: "0" }, supported_parameters: ["temperature"] },
  { id: "vendor/old-api-model", name: "Vendor: Unknown Params", context_length: 4096, pricing: { prompt: "0.000001", completion: "0.000002" } },
] };

/** A page with OpenRouter mocked. `chat` is a queue of responders (request body -> {status, json} or "abort"). */
async function newPage(init = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.chat = []; page.chatLog = []; page.modelFetches = 0; page.hold = null;
  await page.route("https://openrouter.ai/api/v1/models", (r) => { page.modelFetches++; r.fulfill({ json: MODELS, headers: { "access-control-allow-origin": "*" } }); });
  await page.route("https://openrouter.ai/api/v1/chat/completions", async (r) => {
    const req = r.request();
    const body = JSON.parse(req.postData());
    page.chatLog.push({ body, auth: req.headers()["authorization"], title: req.headers()["x-title"] });
    if (page.hold) await page.hold;
    const next = page.chat.shift();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (req.method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    if (!next) return r.fulfill({ status: 500, json: { error: { message: "unexpected request" } }, headers: cors });
    const res = typeof next === "function" ? next(body) : next;
    if (res === "abort") return r.abort("connectionrefused");
    r.fulfill({ status: res.status ?? 200, json: res.json, headers: cors });
  });
  await page.addInitScript((i) => {
    if (!sessionStorage.getItem("__init")) { sessionStorage.setItem("__init", "1"); localStorage.setItem("mathed-web:doc:welcome-seen", "1"); for (const [k, v] of Object.entries(i)) localStorage.setItem(k, v); }
  }, init);
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => window.__mathed?.loaded);
  return [ctx, page];
}
const E = (page, f, ...a) => page.evaluate(([f, a]) => (new Function("e", "a", f))(window.__mathed.editor, a), [f, a]);
const setDoc = async (page, text, caret) => {
  await E(page, "e.setDoc(a[0]); e.view.dispatch({selection:{anchor: a[1] ?? e.view.state.doc.length}}); e.view.focus()", text, caret);
};
const docText = (page) => E(page, "return e.getDoc()");
const msg = (text) => ({ json: { choices: [{ message: { role: "assistant", content: text } }] } });
const toolCall = (expr, id = "call_1") => ({ json: { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: "sympy", arguments: JSON.stringify({ expr }) } }] } }] } });
const panel = (page) => page.textContent("#aipanel");
const waitPanel = (page, re, timeout = 120000) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById("aipanel").textContent), re.source, { timeout });

try {
  // ---- 1. the model menu ----
  {
    const [ctx, page] = await newPage();
    await page.click("#b-settings");
    await page.waitForSelector("#settings:not([hidden])");
    ok((await page.textContent("#settings")).includes("openrouter.ai/keys"), "settings panel links to openrouter.ai/keys");
    ok(/credit limit/.test(await page.textContent("#settings")) && /only to openrouter\.ai/.test(await page.textContent("#settings")), "settings explains credit limit and where the key goes");
    ok(await page.evaluate(() => document.getElementById("set-key").type) === "password", "key field is a password input");
    ok((await page.textContent("#set-model")).includes("openai/gpt-6-luna"), "default model is openai/gpt-6-luna");
    await page.click("#set-model");
    await page.waitForSelector("#set-models .mrow");
    const rows = await page.$$eval("#set-models .mrow", (r) => r.map((x) => x.dataset.id));
    const sug = await page.$$eval("#set-models .mhead", (r) => r.map((x) => x.textContent));
    ok(sug[0] === "Suggested", "a Suggested group comes first");
    const first = rows.slice(0, 2);
    ok(first[0] === "openai/gpt-6-luna" && first[1] === "anthropic/claude-sonnet-5.5", "suggested: default first, then the newest sonnet found by id match (" + first.join(", ") + ")");
    ok(!rows.includes("vendor/no-tools-model"), "models without tool support are filtered out");
    ok(rows.includes("vendor/old-api-model"), "a model whose supported_parameters are not exposed stays");
    const meta = await page.textContent('#set-models .mrow[data-id="anthropic/claude-sonnet-5.5"] .mmeta');
    ok(/1M ctx/.test(meta) && /\$2 in/.test(meta) && /\$10 out/.test(meta), "context length and price per million shown (" + meta + ")");
    await page.fill("#set-search", "talker");
    ok((await page.$$("#set-models .mrow")).length === 0, "search by name: filtered-out model stays hidden");
    await page.fill("#set-search", "sonnet 4");
    ok((await page.$$eval("#set-models .mrow", (r) => r.map((x) => x.dataset.id))).includes("anthropic/claude-sonnet-4"), "search matches id and name words");
    await page.screenshot({ path: `${SHOTS}/ai-models-search.png` });
    await page.click('#set-models .mrow[data-id="anthropic/claude-sonnet-4"]');
    ok(await page.evaluate(() => localStorage.getItem("mathed-web:doc:ai-model")) === "anthropic/claude-sonnet-4", "chosen model is remembered");
    ok(page.modelFetches === 1, "model list fetched once");
    await page.reload(); await page.waitForFunction(() => window.__mathed?.loaded);
    await page.click("#b-settings");
    ok((await page.textContent("#set-model")).includes("claude-sonnet-4"), "model choice survives reload");
    await page.click("#set-model"); await page.waitForSelector("#set-models .mrow");
    ok(page.modelFetches === 1, "model list comes from the one-day localStorage cache after reload");
    ok(await page.evaluate(() => { const c = JSON.parse(localStorage.getItem("mathed-web:doc:ai-models")); return Date.now() - c.t < 60000 && c.list.length === 6; }), "cache holds the list with a timestamp");
    await page.evaluate(() => { const c = JSON.parse(localStorage.getItem("mathed-web:doc:ai-models")); c.t -= 25 * 3600 * 1000; localStorage.setItem("mathed-web:doc:ai-models", JSON.stringify(c)); });
    await page.reload(); await page.waitForFunction(() => window.__mathed?.loaded);
    await page.click("#b-settings"); await page.click("#set-model"); await page.waitForSelector("#set-models .mrow");
    ok(page.modelFetches === 2, "an expired cache is fetched again");
    await ctx.close();
  }

  // ---- 2. key storage ----
  {
    const [ctx, page] = await newPage();
    await page.click("#b-settings");
    await page.fill("#set-key", "sk-or-session");
    const st = () => page.evaluate(() => [sessionStorage.getItem("mathed-web:doc:openrouter-key"), localStorage.getItem("mathed-web:doc:openrouter-key")]);
    let [s, l] = await st();
    ok(s === "sk-or-session" && l === null, "without Remember the key is only in sessionStorage");
    await page.check("#set-remember");
    [s, l] = await st();
    ok(s === null && l === "sk-or-session", "Remember on this device moves it to localStorage");
    await page.uncheck("#set-remember");
    [s, l] = await st();
    ok(s === "sk-or-session" && l === null, "unchecking moves it back to sessionStorage");
    await page.check("#set-remember");
    await page.click("#set-forget");
    [s, l] = await st();
    ok(s === null && l === null && (await page.inputValue("#set-key")) === "", "Forget key clears both stores and the field");
    await ctx.close();
  }

  // ---- 3. no key: settings open at the key field; numeric-only needs neither key nor network ----
  {
    const [ctx, page] = await newPage();
    await setDoc(page, "frac(x^2 - 1, x - 1)");
    await E(page, "e.runCommand('simplify')");
    await page.waitForSelector("#settings:not([hidden])");
    ok(await page.evaluate(() => document.activeElement?.id) === "set-key", "no key: the settings panel opens with the key field focused");
    ok(/paste an OpenRouter key/.test(await page.textContent("#settings .warn")), "and says in one line why");
    ok(page.chatLog.length === 0, "no request was sent without a key");
    await page.click("#set-close");

    await setDoc(page, "1/8 + frac(3, 8)");
    await E(page, "e.runCommand('simplify')");
    await waitPanel(page, /computed here/);
    ok(page.chatLog.length === 0, "numeric-only expression: no OpenRouter request (and no key)");
    ok((await page.$$("#aipanel .aip-line")).length === 2, "numeric result has two lines (frac and approx)");
    await page.screenshot({ path: `${SHOTS}/ai-numeric.png` });
    await E(page, "e.runCommand('ai-below')");
    ok((await docText(page)) === "1/8 + frac(3, 8)\n= frac(1, 2)\napprox 0.5", "numeric result inserted below with = and the old a/b line left alone: " + JSON.stringify(await docText(page)));
    await ctx.close();
  }

  // ---- 4. round trip with a tool call that really runs sympy ----
  {
    const [ctx, page] = await newPage({ "mathed-web:doc:keys": "home" });
    await page.evaluate(() => sessionStorage.setItem("mathed-web:doc:openrouter-key", "sk-or-test-123"));
    await setDoc(page, "frac(x^2 - 1, x - 1)");
    page.chat.push(toolCall("simplify((x**2-1)/(x-1))"), msg("x + 1"));
    await page.keyboard.press("Control+d"); await page.keyboard.press("Control+a");   // Dvorak C-e C-a: the prefix is physical D
    await waitPanel(page, /Insert below/);
    ok(page.chatLog.length === 2, "two requests: the tool call round and the answer");
    const r1 = page.chatLog[0];
    ok(r1.auth === "Bearer sk-or-test-123" && r1.title === "mathed", "Authorization bearer header and X-Title");
    ok(r1.body.model === "openai/gpt-6-luna" && r1.body.reasoning.effort === "low" && r1.body.provider.sort === "latency", "model, reasoning effort low and provider sort latency as on desktop");
    ok(r1.body.tools[0].function.name === "sympy" && r1.body.tools[0].function.parameters.required[0] === "expr", "the sympy tool is declared");
    ok(r1.body.messages[0].role === "system" && r1.body.messages[0].content.startsWith("You are the algebra engine of a math editor.") && r1.body.messages[0].content.endsWith("<=> as appropriate."), "system prompt is the desktop one");
    ok(r1.body.messages[1].content === "Instruction: simplify\n\nSelection:\nfrac(x^2 - 1, x - 1)", "user message format as desktop (no #let lines here)");
    const t = page.chatLog[1].body.messages.at(-1);
    ok(t.role === "tool" && t.tool_call_id === "call_1" && t.content === "x + 1", "sympy really ran in Pyodide and its result went back: " + JSON.stringify(t.content));
    ok(page.chatLog[1].body.messages.at(-2).tool_calls?.[0]?.function?.name === "sympy", "the assistant tool call is echoed back");
    await page.screenshot({ path: `${SHOTS}/ai-result.png` });
    ok(!(await panel(page)).includes("computed here"), "model path says seconds and model name");
    await page.keyboard.press("Control+d"); await page.keyboard.press("Enter");
    ok((await docText(page)) === "frac(x^2 - 1, x - 1)\n= x + 1", "C-e RET inserts below with = : " + JSON.stringify(await docText(page)));
    ok(await page.evaluate(() => document.getElementById("aipanel").hidden), "panel closes after accepting");

    // sympy error text goes back to the model; a failing expression does not break the loop
    await setDoc(page, "sin(x)^2 + cos(x)^2");
    page.chat.push(toolCall("simplify(sin(x)**2 + cos(x)**2)"), toolCall("1/0", "call_2"), msg("1"));
    await E(page, "e.runCommand('simplify')");
    await waitPanel(page, /Insert below/);
    const msgs = page.chatLog.at(-1).body.messages;
    ok(msgs.filter((m) => m.role === "tool").map((m) => m.content).join("|").startsWith("1|error: ZeroDivisionError"), "sympy results and errors both go back to the model: " + JSON.stringify(msgs.filter((m) => m.role === "tool").map((m) => m.content)));
    await E(page, "e.runCommand('ai-cancel')");

    // replace
    await setDoc(page, "a + a + b", 5);
    await E(page, "e.view.dispatch({selection:{anchor:0, head:5}})");
    page.chat.push(msg("$ 2a $"));
    await E(page, "e.runCommand('simplify')");
    await waitPanel(page, /Insert below/);
    ok(page.chatLog.at(-1).body.messages[1].content.endsWith("Selection:\na + a"), "selection is what is sent");
    await E(page, "e.runCommand('ai-replace')");
    ok((await docText(page)) === "2a + b", "replace puts the cleaned result (dollar signs stripped) in place of the selection: " + JSON.stringify(await docText(page)));
    await ctx.close();
  }

  // ---- 5. insert at the CURRENT caret, relation handling, a/b conversion ----
  {
    const [ctx, page] = await newPage();
    await page.evaluate(() => sessionStorage.setItem("mathed-web:doc:openrouter-key", "sk-or-test-123"));
    await setDoc(page, "frac(x^2 - 1, x - 1) = \ny = ", 22);
    page.chat.push(msg("x + 1"));
    await E(page, "e.runCommand('simplify')");
    await waitPanel(page, /At caret/);
    ok(page.chatLog[0].body.messages[1].content.endsWith("Selection:\nfrac(x^2 - 1, x - 1)"), "caret after a trailing = sends the expression before it: " + JSON.stringify(page.chatLog[0].body.messages[1].content));
    ok((await page.$$eval("#aipanel .aip-keys button", (b) => b[0].textContent)).includes("At caret"), "here-mode lists C-e i first");
    await E(page, "e.view.dispatch({selection:{anchor: e.view.state.doc.length}})");   // the caret moved after the request
    await E(page, "e.runCommand('ai-here')");
    ok((await docText(page)) === "frac(x^2 - 1, x - 1) = \ny = x + 1", "C-e i inserts at the current caret, not the request position: " + JSON.stringify(await docText(page)));

    await setDoc(page, "x = ");
    page.chat.push(msg("= a/b\n\"for\" b != 0"));
    await E(page, "e.runCommand('ai-ask')");
    await page.fill("#mini-input", "simplify the right side"); await page.press("#mini-input", "Enter");
    await page.waitForFunction(() => /At caret|Insert below|failed|Nothing/.test(document.getElementById("aipanel").textContent));
    ok(page.chatLog.at(-1).body.messages[1].content.startsWith("Instruction: simplify the right side\n\nSelection:\nx"), "ask passes the instruction");
    await E(page, "e.runCommand('ai-here')");
    const d = await docText(page);
    ok(d === "x = frac(a, b)\n\"for\" b != 0", "a leading = of the result is dropped after a typed =, a/b becomes frac, the remark goes below: " + JSON.stringify(d));
    await ctx.close();
  }

  // ---- 6. errors ----
  {
    const [ctx, page] = await newPage();
    await page.evaluate(() => sessionStorage.setItem("mathed-web:doc:openrouter-key", "sk-or-bad"));
    const cases = [
      [{ status: 401, json: { error: { message: "No auth credentials found" } } }, /did not accept the key/],
      [{ status: 402, json: { error: { message: "Insufficient credits" } } }, /no credit left/],
      [{ status: 429, json: { error: { message: "rate" } } }, /too many requests/],
      ["abort", /network error/],
      [{ status: 404, json: { error: { message: "No endpoints found that support tool use" } } }, /does not support tool calls/],
      [{ status: 200, json: { error: { code: 402, message: "Insufficient credits" } } }, /no credit left/],
    ];
    for (const [res, re] of cases) {
      await setDoc(page, "x^2 + x^2");
      page.chat.push(res);
      await E(page, "e.runCommand('simplify')");
      await waitPanel(page, /failed:/, 20000).catch(async () => console.log("   no failure shown for", re, "panel:", await panel(page), "status:", await page.textContent("#status"), "log", page.chatLog.length, "queue", page.chat.length, page.errors));
      const t = await panel(page);
      ok(re.test(t), "error shown readably: " + t.slice(0, 110));
      if (re.source === "did not accept the key") await page.screenshot({ path: `${SHOTS}/ai-error.png` });
      await E(page, "e.runCommand('ai-cancel')");
    }
    await ctx.close();
  }

  // ---- 7. cancel: a pending request, and a runaway sympy computation ----
  {
    const [ctx, page] = await newPage();
    await page.evaluate(() => sessionStorage.setItem("mathed-web:doc:openrouter-key", "sk-or-test-123"));
    await setDoc(page, "x^2 + x^2");
    let release; page.hold = new Promise((r) => (release = r));
    page.chat.push(msg("2x^2"));
    await E(page, "e.runCommand('simplify')");
    await waitPanel(page, /simplifying|asking/, 5000);
    await page.waitForFunction(() => document.getElementById("aipanel").textContent.includes("Cancel"));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("aipanel").hidden);
    ok(true, "Escape cancels a pending request");
    release(); page.hold = null; page.chat.length = 0;
    await page.waitForTimeout(300);
    ok(await panel(page) === "", "a late answer after cancel does not show up");

    // tom keymap C-g
    await page.click("#b-settings"); await page.selectOption("#s-keys", "home"); await page.click("#set-close");
    let rel2; page.hold = new Promise((r) => (rel2 = r)); page.chat.push(msg("2x^2"));
    await setDoc(page, "x^2 + x^2");
    await E(page, "e.runCommand('simplify')");
    await page.waitForFunction(() => document.getElementById("aipanel").textContent.includes("Cancel"));
    await page.keyboard.press("Control+g");
    await page.waitForFunction(() => document.getElementById("aipanel").hidden);
    ok(true, "C-g cancels in the tom keymap");
    rel2(); page.hold = null; page.chat.length = 0;

    // a runaway sympy call: timeout kills the worker, the model gets the error, and the next call works
    await page.evaluate(() => { window.__mathed.sympy.timeout = 2500; });
    await setDoc(page, "x^2 + x^2");
    page.chat.push(toolCall("Integer(7)**(10**9)"), (b) => msg(JSON.stringify(b.messages.at(-1).content)));
    await E(page, "e.runCommand('simplify')");
    await waitPanel(page, /Insert below|failed/);
    const last = page.chatLog.at(-1).body.messages.at(-1);
    ok(last.role === "tool" && /timed out after 2\.5s/.test(last.content), "runaway sympy is stopped by the timeout and reported to the model: " + JSON.stringify(last.content));
    await E(page, "e.runCommand('ai-cancel')");
    page.chat.push(toolCall("factor(x**2 - y**2)"), (b) => msg(b.messages.at(-1).content));
    await setDoc(page, "x^2 - y^2");
    await E(page, "e.runCommand('simplify')");
    await waitPanel(page, /Insert below|failed/);
    ok(page.chatLog.at(-1).body.messages.at(-1).content === "(x - y)*(x + y)", "the worker was respawned and works again");
    await E(page, "e.runCommand('ai-cancel')");

    // cancel while sympy runs
    await page.evaluate(() => { window.__mathed.sympy.timeout = 60000; });
    page.chat.push(toolCall("Integer(7)**(10**9)"));
    await setDoc(page, "x^2 + x^2");
    await E(page, "e.runCommand('simplify')");
    await page.waitForFunction(() => /sympy: Integer/.test(document.getElementById("status").textContent), null, { timeout: 120000 });
    await page.waitForTimeout(800);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("aipanel").hidden);
    ok(await page.evaluate(() => window.__mathed.sympy.w === null), "Escape during a sympy computation terminates the worker");
    ok(page.errors.length === 0, "no page errors: " + page.errors.join(" | "));
    await ctx.close();
  }
} catch (e) {
  console.log("FAIL exception", e);
  fails++;
} finally {
  await browser.close();
  server.kill();
}
console.log(fails ? `${fails} FAILED` : "all ok");
process.exit(fails ? 1 : 0);
