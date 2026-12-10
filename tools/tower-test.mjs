// Typing the same script twice nests (x^2^3^4 is a tower, not x^(2)^(3)), and an operator after a tower leaves all of it.
import { start } from "./lib.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t = await start(8978);
try {
  const P = await t.page();
  const line = () => P.evaluate(() => window.__mathed.editor.getDoc().split("\n")[0]);
  const cases = [["x^2^3^4", "x^(2^(3^(4)))"], ["e^x^2 dx", "e^(x^(2)) dx"], ["x^2^3+1", "x^(2^(3))+1"], ["x_1^2", "x_(1)^(2)"]];
  for (const [keys, want] of cases) {
    await P.reset(""); await sleep(300);
    await P.keyboard.type(keys, { delay: 30 }); await sleep(1200);
    const got = await line();
    t.ok(got === want, `typing ${keys} gives ${want} (got ${got})`);
  }
  await P.reset(""); await P.keyboard.type("x^2^3^4", { delay: 30 }); await sleep(1500);
  await P.screenshot({ path: (process.env.MATHED_OUT || "/tmp") + "/tower.png", clip: { x: 0, y: 30, width: 500, height: 160 } });
  t.ok(t.errors.length === 0, "no page errors " + t.errors.join(";"));
} finally { await t.browser.close(); t.server.kill(); }
process.exit(t.fails ? 1 : 0);
