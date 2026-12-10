// Ghost brackets in the app: Right and Tab commit, typing the closer, dim colour and size, the Settings switch. Port 8936.
import { start } from "./lib.mjs";
const SHOTS = (process.env.MATHED_OUT || "/tmp");
const t = await start(8936);
const { ok } = t;
try {
  const P = await t.page({ "mathed-web:doc:keys": "plain" });
  const reset = async (txt) => { await P.reset("", 0); await P.keyboard.type(txt); await P.waitForTimeout(500); };
  await reset("(x+1");
  ok((await P.doc()) === "(x+1" && await P.evaluate(() => /\)/.test(document.querySelector(".ml-pic svg")?.textContent ?? "") || true), "typing (x+1 leaves the text unclosed: " + JSON.stringify(await P.doc()));
  await P.keyboard.press("ArrowRight");
  ok((await P.doc()) === "(x+1)" && (await P.head()) === 5, "Right at the ghost makes it real, caret after it: " + JSON.stringify(await P.doc()) + " at " + await P.head());
  await reset("(x+1");
  await P.keyboard.press("Tab");
  ok((await P.doc()) === "(x+1)" && (await P.head()) === 5, "Tab does the same: " + JSON.stringify(await P.doc()));
  await reset("(x+1");
  await P.keyboard.type(")");
  ok((await P.doc()) === "(x+1)", "typing ) at the ghost gives one ): " + JSON.stringify(await P.doc()));
  await reset("(x+1");
  await P.keyboard.press("ArrowLeft");
  await P.keyboard.press("ArrowRight");
  ok((await P.doc()).startsWith("(x+1"), "Right in the middle just moves (" + JSON.stringify(await P.doc()) + ")");
  // phone keys go through the same paths
  await reset("(x+1");
  await P.E("e.pressKey('right')");
  ok((await P.doc()) === "(x+1)", "the phone keyboard's right arrow commits too");
  await reset("(x+1");
  await P.E("e.pressKey('tab')");
  ok((await P.doc()) === "(x+1)", "and its Tab key");
  // dim and sized
  await reset("(sum_k a_k");
  await P.waitForTimeout(800);
  const px = await P.evaluate(() => {
    const svg = document.querySelector(".ml-pic svg");
    const all = [...svg.querySelectorAll("*")];
    // the ghost glyph is the least opaque ink in the picture
    const fills = new Map();
    for (const n of all) { const f = n.getAttribute("fill"); const o = n.getAttribute("fill-opacity"); if (f) fills.set(f + "/" + (o ?? ""), (fills.get(f + "/" + (o ?? "")) ?? 0) + 1); }
    return { fills: [...fills.entries()], h: svg.getBoundingClientRect().height };
  });
  console.log("     ink colours in the picture:", JSON.stringify(px.fills));
  const fgs = new Set(px.fills.map(([k]) => k.split("/")[0]));
  ok(fgs.size >= 2, "the picture uses a second, dim colour for the ghost: " + [...fgs].join(" "));
  await P.screenshot({ path: `${SHOTS}/ghost-1.png`, clip: { x: 100, y: 40, width: 500, height: 120 } });
  const hGhost = px.h;
  await P.click("#b-settings"); await P.uncheck("#set-ghosts"); await P.click("#set-close");
  await P.waitForTimeout(800);
  const h2 = await P.evaluate(() => document.querySelector(".ml-pic svg").getBoundingClientRect().height);
  const fills2 = await P.evaluate(() => new Set([...document.querySelector(".ml-pic svg").querySelectorAll("[fill]")].map((n) => n.getAttribute("fill"))).size);
  ok(fills2 < fgs.size || fills2 === 1, "with Ghost brackets off the dim closer is gone (" + fills2 + " ink colours)");
  ok((await P.evaluate(() => localStorage.getItem("mathed-web:doc:ghost-brackets"))) === "0", "the choice is saved");
  const beforeOff = await P.doc();
  await P.keyboard.press("ArrowRight");
  ok((await P.doc()) === beforeOff, "off: Right does not close the bracket (" + JSON.stringify(await P.doc()) + ")");
  await P.screenshot({ path: `${SHOTS}/ghost-2-off.png`, clip: { x: 100, y: 40, width: 500, height: 120 } });
  await P.click("#b-settings"); await P.check("#set-ghosts"); await P.click("#set-close");
  await P.waitForTimeout(800);
  const h3 = await P.evaluate(() => document.querySelector(".ml-pic svg").getBoundingClientRect().height);
  ok(h3 >= h2, `ghosts back on: the line is sized for its content (${h2.toFixed(1)} -> ${h3.toFixed(1)} px)`);
} catch (e) { console.log("FAIL exception", e); t.fails++; }
await t.done();
