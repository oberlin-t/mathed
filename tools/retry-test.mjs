// A dropped download of the typst compiler is retried; three failures show the load error.
import { start } from "./lib.mjs";
const t = await start(8977);
const ctx = await t.browser.newContext({viewport:{width:1100,height:800}}); const p = await ctx.newPage();
let n = 0;
await p.route(/web_compiler_bg\.wasm/, r => (++n === 1 ? r.abort("connectionreset") : r.continue()));
await p.goto("http://localhost:8977/");
await p.waitForFunction(() => document.querySelectorAll(".ml-pic svg").length >= 5, null, { timeout: 60000 }).catch(()=>{});
t.ok(n === 2, `compiler requested twice (got ${n})`);
t.ok(await p.evaluate(() => document.querySelectorAll(".ml-pic svg").length >= 5), "formulas render after one dropped download");
t.ok(!(await p.evaluate(() => document.body.innerText.includes("could not be loaded"))), "no load error shown");
const ctx2 = await t.browser.newContext(); const q = await ctx2.newPage(); let m = 0;
await q.route(/web_compiler_bg\.wasm/, r => { m++; r.abort("connectionreset"); });
await q.goto("http://localhost:8977/"); await q.waitForTimeout(9000);
t.ok(m === 3 && await q.evaluate(() => document.body.innerText.includes("could not be loaded")), `gives up after 3 tries with the error (tries ${m})`);
await t.browser.close(); t.server.kill(); process.exit(t.fails ? 1 : 0);
