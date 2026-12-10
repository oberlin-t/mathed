import { chromium } from "playwright-core";
const browser = await chromium.launch({ executablePath: (process.env.CHROMIUM || "/run/current-system/sw/bin/chromium"), headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
page.on("pageerror", (e) => console.log("pageerror:", e.message));
page.on("console", (m) => { if (!m.text().startsWith("[mathed] key") && !m.text().includes("deprecated")) console.log("console:", m.text()); });
await page.goto("http://localhost:8930/");
await page.waitForFunction(() => window.__mathed?.loaded);
const E = () => page.evaluate(() => ({ doc: window.__mathed.editor.getDoc(), head: window.__mathed.editor.view.state.selection.main.head, anchor: window.__mathed.editor.view.state.selection.main.anchor }));
const waitSvgs = (n) => page.waitForFunction((n) => document.querySelectorAll(".ml-pic svg").length >= n, n, { timeout: 30000 });
await page.evaluate(() => window.__mathed.editor.setDoc("sum_(k=1)^n 1/k = e^x\nhello x^2 world\nabc"));
await waitSvgs(2); await page.waitForTimeout(300);
// click into the first formula, near the 'k' in the fraction
const pic = await page.$(".ml-pic svg");
const box = await pic.boundingBox();
console.log("pic box", JSON.stringify(box));
await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.5);
console.log("after click:", JSON.stringify(await E()));
await page.keyboard.press("ArrowLeft"); console.log("left:", (await E()).head);
await page.keyboard.press("ArrowUp"); console.log("up:", (await E()).head);
await page.keyboard.press("ArrowDown"); console.log("down:", (await E()).head);
await page.keyboard.press("ArrowDown"); console.log("down2:", (await E()).head);
await page.keyboard.press("ArrowUp"); console.log("up2:", (await E()).head);
// selection with shift+arrows
await page.keyboard.press("Home");
await page.keyboard.down("Shift"); for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight"); await page.keyboard.up("Shift");
console.log("sel:", JSON.stringify(await E()), "selrects:", await page.evaluate(() => document.querySelectorAll(".ml-sel").length));
await page.screenshot({ path: (process.env.MATHED_OUT || "/tmp") + "/shot3.png", clip: { x: 0, y: 0, width: 1000, height: 220 } });
// typing with a selection wraps: ( around
await page.keyboard.press("/"); console.log("wrap /:", JSON.stringify((await E()).doc.split("\n")[0]));
await page.keyboard.press("Control+z"); console.log("undo:", JSON.stringify((await E()).doc.split("\n")[0]));
// raw toggle
await page.keyboard.press("Alt+t");
console.log("raw line:", await page.evaluate(() => document.querySelectorAll(".ml-rawline").length));
await page.keyboard.press("Alt+t");
// Tab
await page.keyboard.press("Home"); await page.keyboard.press("Tab"); console.log("tab:", (await E()).head);
// errors
await page.keyboard.press("Control+End"); await page.keyboard.press("Enter"); await page.keyboard.type("a $ b");
await page.waitForTimeout(500);
console.log("fail lines:", await page.evaluate(() => document.querySelectorAll(".ml-fail,.ml-err").length));
// vim
await page.evaluate(() => window.__mathed.editor.setDoc("1/2 + x^2\nsecond line"));
await page.waitForTimeout(300);
await page.click("#b-settings"); await page.selectOption("#s-keys", "vim"); await page.click("#set-close");
await page.click(".cm-content");
await page.keyboard.press("Escape");
await page.keyboard.press("g"); await page.keyboard.press("g");
await page.keyboard.press("0");
for (let i = 0; i < 3; i++) await page.keyboard.press("l");
console.log("vim after 3 l:", (await E()).head, "line:", JSON.stringify((await E()).doc.split("\n")[0]));
await page.keyboard.press("j"); console.log("vim j:", (await E()).head);
await page.keyboard.press("i"); await page.keyboard.type("^"); console.log("vim insert ^:", JSON.stringify((await E()).doc));
await page.screenshot({ path: (process.env.MATHED_OUT || "/tmp") + "/shot4.png", clip: { x: 0, y: 0, width: 1000, height: 220 } });
await browser.close();
