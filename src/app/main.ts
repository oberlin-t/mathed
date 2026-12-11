import { EditorView } from "@codemirror/view";
import { loadNames, loadWords, opts } from "../core";
import { DEMO } from "./demo";
import { COMMANDS, KEYMAPS, KeymapName } from "./keymaps";
import * as kblayout from "./kblayout";
import { BROWSER_NOTE, chordLabel, currentLayout, detectLayout, detectedLayout, helpLines, label, layoutListeners, prefixLabel, reservedHits } from "./kblayout";
import { TUTORIAL_HEADING, exercises, placeholders, renderTutorial, renderWelcome } from "./tutorial";
import { inkState, setInk } from "./ink";
import { columnPx, createEditor, syncGutter, latency, latencyStats, setWidthFromPx, store } from "./editor";
import { loadState } from "./render";
import { createPhone, phoneDeclined, phoneRemembered } from "./phone";
import { DocStore, KEY, TooLarge, decodeDoc, encodeDoc, fingerprint } from "./docs";
import { ls, legacyUser, markDefaults, storageState } from "./storage";
import { WELCOME_CARET_LINE } from "./welcome";
import { WorkerSympy } from "./ai";
import { createAiUi } from "./ai-ui";
import { createSettingsPanel, settings } from "./settings";
import { applyTheme, themeListeners, themePref } from "./theme";
import { extractImages, getImage, imageLine, prepareImage, putImage, withImages } from "./images";
import { sanitizeSvg } from "./render";
import { addInk, removeInk, inkField } from "./ink";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $("status");
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const rel = (p: string) => new URL(p, import.meta.url).href;

// ---- download progress of the typst compiler (28 MB) ----
{
  const box = $("load"), text = $("load-text"), bar = $("load-bar") as HTMLProgressElement;
  const mb = (n: number) => (n / 1048576).toFixed(1);
  const show = () => {
    if (loadState.error) {
      box.classList.add("failed");
      text.textContent = "The typst compiler (WebAssembly) could not be loaded: " + loadState.error +
        ". You can still read and edit the text, but mathed cannot draw formulas. Check your connection and reload the page. An old browser without WebAssembly also causes this.";
    } else if (loadState.done) box.hidden = true;
    else if (loadState.known && loadState.total) {
      bar.max = loadState.total; bar.value = loadState.received;
      text.textContent = `Loading the typst compiler: ${mb(loadState.received)} of ${mb(loadState.total)} MB (${Math.min(100, Math.round(100 * loadState.received / loadState.total))}%)`;
    } else {
      bar.removeAttribute("value");
      text.textContent = loadState.received ? `Loading the typst compiler: ${mb(loadState.received)} MB received (total size unknown)` : "Loading the typst compiler...";
    }
  };
  loadState.listeners.push(show);
  show();
  if (typeof WebAssembly === "undefined") { loadState.error = "this browser has no WebAssembly"; show(); }
}

const SHARE_LIMIT = 200_000;
const today = () => { const d = new Date(), z = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };

async function boot() {
  applyTheme(themePref());
  // typst names (names.json, made once with the typst CLI) and the English word list
  const [names, words] = await Promise.all([
    fetch(rel("names.json")).then((r) => r.json()),
    fetch(rel("mathed-words.txt")).then((r) => r.text()),
  ]);
  loadNames(names);
  loadWords(words);

  opts.markers = settings.showMarkers;
  opts.ghosts = settings.ghosts;
  syncGutter();
  const parent = $("editor");
  setWidthFromPx(columnPx(parent));
  await detectLayout();
  const WKEY = KEY + ":welcome-seen";
  // a stranger (nothing stored) starts in the Welcome document, which has the tutorial below it; everyone else keeps what they have
  const firstRun = ls.get(KEY + ":index") === null && ls.get(KEY) === null;
  const docs = new DocStore(ls, firstRun ? renderWelcome(currentLayout(), "plain") : DEMO, firstRun ? "Welcome" : "My notes");
  markDefaults();
  let sharedNote = "";
  const IMPORTS = KEY + ":imports";
  /** Import a share link's payload as a new document, or find the document an earlier import of the same text made.
   * Returns the document id, or null with `sharedNote` set. */
  const importShared = async (payload: string): Promise<string | null> => {
    try {
      const got = await extractImages(await decodeDoc(payload));
      const fp = fingerprint(got.text);
      let seen: Record<string, string> = {};
      try { seen = JSON.parse(ls.get(IMPORTS) ?? "{}") || {}; } catch { /* none */ }
      if (seen[fp] && docs.list.some((d) => d.id === seen[fp])) return seen[fp];
      const id = docs.create("Shared " + today(), got.text);
      seen[fp] = id;
      ls.set(IMPORTS, JSON.stringify(seen));
      if (got.rejected) sharedNote = `mathed could not use ${got.rejected} picture${got.rejected > 1 ? "s" : ""} in the link, because it accepts only PNG, JPEG, WebP and GIF pictures. A placeholder shows in each place.`;
      return id;
    } catch (e) {
      sharedNote = e instanceof TooLarge ? "This share link holds a document that is too large to open (" + e.message + "). Your own documents are not changed."
        : "This share link is damaged or cut off, so mathed could not open it. Your own documents are not changed.";
      return null;
    }
  };
  // a share link in the address: import it as a new document, then clear the hash
  if (location.hash.startsWith("#d=")) {
    const id = await importShared(location.hash.slice(3));
    if (id) docs.setActive(id);
    history.replaceState(null, "", location.pathname + location.search);
  }
  const setStatus = (t: string) => { status.textContent = t; };
  let timer: number | undefined;
  let lastSaved = docs.read();     // the text this tab last read from or wrote to storage for the open document
  const saveNow = (doc: string) => { lastSaved = doc; docs.write(doc); };
  const flush = () => { if (timer !== undefined) { clearTimeout(timer); timer = undefined; saveNow(editor.getDocFull()); } };
  const editor = createEditor(parent, docs.read(), (doc) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => { timer = undefined; saveNow(doc); }, 300); // persistence
  });
  if (firstRun) {
    const ln = editor.view.state.doc.line(Math.min(WELCOME_CARET_LINE, editor.view.state.doc.lines));
    editor.view.dispatch({ selection: { anchor: ln.from } });
  }
  window.addEventListener("pagehide", flush);
  window.addEventListener("beforeunload", flush);

  $("b-raw").onclick = () => { editor.toggleRaw(); editor.view.focus(); };
  $("b-rawall").onclick = () => { editor.toggleRawAll(); editor.view.focus(); };
  // strangers get the plain keys; a chosen one is remembered (the old name "tom" is now "home"). Someone who used the
  // app before the plain default and never chose keeps the home-row keys they had.
  const savedKeys = ls.get(KEY + ":keys");
  let mapName: KeymapName = (savedKeys === "tom" ? "home" : savedKeys) as KeymapName || (legacyUser ? "home" : "plain");
  if (savedKeys === "tom") ls.set(KEY + ":keys", "home");
  const keyListeners: (() => void)[] = [];
  const applyKeys = (n: KeymapName) => { mapName = n; editor.setKeymap(n); for (const f of keyListeners) f(); };
  const chooseKeys = (n: KeymapName) => { ls.set(KEY + ":keys", n); applyKeys(n); };
  applyKeys(KEYMAPS[mapName] ? mapName : legacyUser ? "home" : "plain");
  $("b-demo").onclick = () => { flush(); const id = docs.create("Demo", DEMO); switchTo(id); editor.view.focus(); };
  const download = (name: string, text: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  // pictures travel as `// img:ID data:...` comment lines at the end of the file; opening the file takes them out again
  const save = async () => download((docs.info().name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/^[_.\s]+|[_.\s]+$/g, "") || "notes") + ".math", (await withImages(editor.getDocFull())).text);
  $("b-export").onclick = save;
  const file = $("f-import") as HTMLInputElement;
  const open = () => file.click();
  $("b-import").onclick = open;

  // ---- documents ----
  const menu = $("docmenu");
  const nameEl = $("docname");
  const switchTo = (id: string) => {
    flush();
    docs.setActive(id);
    editor.setDoc(docs.read());
    lastSaved = docs.read();
    nameEl.textContent = docs.info().name;
  };
  /** Open a .math or text file as a new document (File > Open, and a file dropped on the editor). */
  const openFile = async (f: File) => {
    flush();
    const got = await extractImages(await f.text());
    const id = docs.create(f.name.replace(/\.(math|txt)$/i, ""), got.text);
    switchTo(id);
    if (got.rejected) setStatus(`mathed could not use ${got.rejected} picture${got.rejected > 1 ? "s" : ""} in the file. It accepts only PNG, JPEG, WebP and GIF. A placeholder shows in each place.`);
  };
  file.onchange = async () => { const f = file.files?.[0]; file.value = ""; if (f) await openFile(f); };
  window.addEventListener("mathed-open-file", ((e: CustomEvent) => void openFile(e.detail.file)) as EventListener);
  // a file dropped anywhere else on the page must not replace the page
  window.addEventListener("dragover", (e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
  window.addEventListener("drop", (e) => {
    if (e.defaultPrevented || !e.dataTransfer?.files.length) return;
    e.preventDefault();
    const f = [...e.dataTransfer.files].find((x) => /\.(math|txt)$/i.test(x.name) || x.type === "text/plain");
    if (f) void openFile(f);
    else { const im = [...e.dataTransfer.files].filter((x) => x.type.startsWith("image/")); if (im.length) void insertImages(im); }
  });
  type Mode = "list" | "rename" | "delete";
  const drawMenu = (mode: Mode = "list") => {
    const cur = docs.info();
    let h = docs.list.map((d) => `<div class="row${d.id === docs.active ? " cur" : ""}" data-id="${esc(d.id)}">${esc(d.name)}</div>`).join("");
    h += '<div class="acts">';
    if (mode === "list") h += '<button id="dm-new">New</button><button id="dm-ren">Rename</button><button id="dm-del">Delete</button><button id="dm-close">Close</button>';
    else if (mode === "rename") h += `<input id="dm-name" value="${esc(cur.name)}" maxlength="60"><button id="dm-ok">Rename</button><button id="dm-cancel">Cancel</button>`;
    else h += `<span>Delete "${esc(cur.name)}"? You cannot undo this.</span><button id="dm-yes">Delete</button><button id="dm-cancel">Cancel</button>`;
    menu.innerHTML = h + "</div>";
    const q = (id: string) => menu.querySelector("#" + id) as HTMLElement | null;
    menu.querySelectorAll<HTMLElement>(".row").forEach((r) => r.onclick = () => { switchTo(r.dataset.id!); menu.hidden = true; editor.view.focus(); });
    const hook = (id: string, f: () => void) => { const e = q(id); if (e) e.onclick = f; };
    hook("dm-new", () => { flush(); const id = docs.create("Untitled", ""); switchTo(id); drawMenu("rename"); });
    hook("dm-ren", () => drawMenu("rename"));
    hook("dm-del", () => drawMenu("delete"));
    hook("dm-close", () => { menu.hidden = true; editor.view.focus(); });
    hook("dm-cancel", () => drawMenu());
    const doRename = () => { docs.rename(docs.active, (q("dm-name") as HTMLInputElement).value); nameEl.textContent = docs.info().name; drawMenu(); };
    hook("dm-ok", doRename);
    hook("dm-yes", () => { flush(); const next = docs.remove(docs.active); docs.setActive(next); editor.setDoc(docs.read()); lastSaved = docs.read(); nameEl.textContent = docs.info().name; drawMenu(); });
    const inp = q("dm-name") as HTMLInputElement | null;
    if (inp) {
      inp.focus(); inp.select();
      inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") doRename(); else if (e.key === "Escape") drawMenu(); };
    }
  };
  $("b-docs").onclick = () => { if (menu.hidden) { drawMenu(); menu.hidden = false; } else menu.hidden = true; };
  document.addEventListener("mousedown", (e) => {
    if (!menu.hidden && !menu.contains(e.target as Node) && !$("b-docs").contains(e.target as Node)) menu.hidden = true;
  });
  nameEl.textContent = docs.info().name;

  // ---- storage trouble: the text stays in this tab, and the user is told once ----
  const bar = $("storebar");
  const showBar = () => {
    const p = storageState.problem;
    bar.hidden = !p;
    if (!p) return;
    bar.innerHTML = `<span>${p === "blocked" ? "This browser blocks storage for this site, so your documents are not saved. They are lost when you close the tab." : "The browser storage is full, so your latest changes are not saved. They stay in this tab."} To keep your work, download a copy.</span><button id="sb-dl">Download .math</button>`;
    $("sb-dl").onclick = () => void save();
  };
  storageState.listeners.push(showBar);
  showBar();

  // ---- two tabs: a change made in another tab arrives through the storage event ----
  window.addEventListener("storage", (e) => {
    if (e.storageArea !== localStorage) return;
    if (e.key === KEY + ":index") { if (docs.refresh()) { nameEl.textContent = docs.info().name; if (!menu.hidden) drawMenu(); } return; }
    if (e.key !== docs.textKeyOf()) return;
    const theirs = e.newValue ?? "";
    const mine = editor.getDocFull();
    const dirty = timer !== undefined || mine !== lastSaved;
    if (!dirty) {
      // nothing unsaved here: take the other tab's text, keeping the caret where it was
      const head = editor.view.state.selection.main.head;
      editor.setDoc(theirs);
      lastSaved = theirs;
      editor.view.dispatch({ selection: { anchor: Math.min(head, editor.view.state.doc.length) } });
    } else if (theirs !== mine) {
      // both changed: this tab keeps its text, the other version is kept as its own document
      const name = docs.info().name + " (other tab)";
      docs.create(name, theirs);
      flush(); saveNow(editor.getDocFull());
      setStatus(`Another tab also changed this document. Your version stays here. mathed saved the other version as "${name}" in Documents.`);
      if (!menu.hidden) drawMenu();
    }
  });

  // ---- share link ----
  const box = $("sharebox");
  const showBox = (html: string) => {
    box.innerHTML = html + '<button id="sb-close">Close</button>';
    box.hidden = false;
    $("sb-close").onclick = () => { box.hidden = true; editor.view.focus(); };
  };
  $("b-share").onclick = async () => {
    const base = location.origin + location.pathname + location.search + "#d=";
    const full = editor.getDocFull();
    let url = base + (await encodeDoc(full));
    let note = "";
    const pics = await withImages(full);
    if (pics.count) {
      const withPics = base + (await encodeDoc(pics.text));
      if (withPics.length <= SHARE_LIMIT) { url = withPics; note = ` It includes ${pics.count} picture${pics.count > 1 ? "s" : ""}.`; }
      else note = ` mathed left out the ${pics.count} picture${pics.count > 1 ? "s" : ""}, because the link would be ${Math.round(withPics.length / 1000)} KB with ${pics.count > 1 ? "them" : "it"} and the limit is ${SHARE_LIMIT / 1000} KB. The other person sees a placeholder for each picture. To send the pictures, use Download .math.`;
    }
    let copied = false;
    try { await navigator.clipboard.writeText(url); copied = true; } catch { /* the box below has it */ }
    showBox(`<p>${copied ? "The link is copied to your clipboard." : "Copy this link."} Anyone who opens the link gets this text as a new document in their own browser. mathed uploads nothing, because the text is inside the link (${url.length} characters).${note}</p><input id="sb-url" readonly value="${esc(url)}">`);
    ($("sb-url") as HTMLInputElement).select();
  };
  if (sharedNote) showBox(`<p class="err">${esc(sharedNote)}</p>`);
  window.addEventListener("hashchange", async () => {
    if (!location.hash.startsWith("#d=")) return;
    const payload = location.hash.slice(3);
    history.replaceState(null, "", location.pathname + location.search);
    sharedNote = "";
    const id = await importShared(payload);
    if (id) {
      switchTo(id);
      const lost = storageState.problem ? " The browser could not store it, because storage is full or blocked. It stays in this tab only. To keep it, download it." : "";
      setStatus("Opened the shared document." + lost);
      if (sharedNote) showBox(`<p class="err">${esc(sharedNote)}</p>`);
    } else showBox(`<p class="err">${esc(sharedNote)}</p>`);
  });

  // ---- the ? panel: the first document is the Welcome document (with the tutorial in it), so nothing opens by itself ----
  const welcome = $("welcome");
  /** Jump to the tutorial: the "# Tutorial" heading in the open document, or in another document that has it (the Welcome
   * document, or the separate Tutorial document of an earlier version). Only when no document has it, a new Welcome document
   * with the tutorial is made, so repeated requests never make copies. */
  const findTutorial = (): { id: string; line: number } | null => {
    const at = (text: string) => text.split("\n").indexOf(TUTORIAL_HEADING);
    const open = at(editor.getDocFull());
    if (open >= 0) return { id: docs.active, line: open + 1 };
    flush();
    for (const d of docs.list) { if (d.id === docs.active) continue; const n = at(docs.read(d.id)); if (n >= 0) return { id: d.id, line: n + 1 }; }
    return null;
  };
  const openTutorial = () => {
    let hit = findTutorial();
    if (!hit) {
      flush();
      const id = docs.create("Welcome and tutorial", renderWelcome(undefined, mapName));
      hit = { id, line: renderWelcome(undefined, mapName).split("\n").indexOf(TUTORIAL_HEADING) + 1 };
    }
    if (hit.id !== docs.active) switchTo(hit.id);
    welcome.hidden = true; ls.set(WKEY, "1");
    editor.gotoLine(hit.line);
    // lines far down the page change height when they are drawn, so scroll again until the compile queue is empty
    // (this stops when the caret moves)
    const head = editor.view.state.selection.main.head;
    const toTop = () => editor.view.dispatch({ effects: EditorView.scrollIntoView(head, { y: "start", yMargin: 12 }) });
    const settle = (tries: number) => window.setTimeout(() => {
      if (editor.view.state.selection.main.head !== head) return;
      toTop();
      if (store.busy && tries < 60) settle(tries + 1);
    }, 150);
    toTop(); settle(0);
    editor.view.focus();
  };
  const drawWelcome = () => {
    welcome.innerHTML = `<h2>mathed</h2>
<p>Every line is math in typst syntax. mathed typesets each line while you type.</p>
<p>The tutorial is in the Welcome document, below the first examples. It has small exercises for the keys, math, prose, drawing, pictures and sharing. To list every key, press ${esc(prefixLabel(mapName))} and then <code>?</code>.</p>
<div class="wbtns"><button id="w-tut">Go to the tutorial</button><button id="w-keys">Key list</button><button class="close" id="w-close">Close</button></div>`;
    $("w-close").onclick = () => { welcome.hidden = true; editor.view.focus(); };
    $("w-tut").onclick = openTutorial;
    $("w-keys").onclick = () => { welcome.hidden = true; editor.view.focus(); showHelp(); };
  };
  $("b-welcome").onclick = () => { if (welcome.hidden) { drawWelcome(); welcome.hidden = false; } else welcome.hidden = true; };
  $("b-tutorial").onclick = openTutorial;

  // ---- phones and tablets ----
  const phone = createPhone(editor, $("pk"), $("pk-fab"), (on) => { $("b-phone").setAttribute("aria-pressed", String(on)); $("b-phone").classList.toggle("on", on); setWidthFromPx(columnPx(parent)); editor.rerender(); /* phone padding differs */ });
  $("b-phone").onclick = () => { if (phone.isOn()) phone.disable(); else { $("mobile").hidden = true; phone.enable(); } };
  if (phoneRemembered()) phone.enable();
  else if (!phoneDeclined() && (matchMedia("(pointer: coarse) and (hover: none)").matches || innerWidth < 640)) {
    const note = $("mobile");
    note.hidden = false;
    $("b-mobile-ok").onclick = () => { note.hidden = true; };
    $("b-mobile-phone").onclick = () => { note.hidden = true; phone.enable(); };
  }

  // ---- minibuffer: search, goto line, command palette ----
  const mini = $("mini"), miniIn = $("mini-input") as HTMLInputElement, miniLabel = $("mini-label");
  let miniDone: ((v: string | null, live?: boolean) => void) | null = null;
  let miniLive = false;
  const ask = (label: string, done: (v: string | null, live?: boolean) => void, opts: { live?: boolean; list?: string[] } = {}) => {
    miniLabel.textContent = label;
    miniIn.value = "";
    $("mini-list").innerHTML = (opts.list ?? []).map((x) => `<option value="${x}">`).join("");
    miniDone = done; miniLive = !!opts.live;
    mini.hidden = false; miniIn.focus();
  };
  const closeMini = (v: string | null) => {
    const d = miniDone; miniDone = null; mini.hidden = true;
    editor.view.focus();
    if (d) d(v);
  };
  miniIn.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); if (miniLive) { miniDone?.(miniIn.value, true); } else closeMini(miniIn.value); }
    else if (e.key === "Escape" || (e.ctrlKey && e.key === "g")) { e.preventDefault(); closeMini(null); }
    else if (miniLive && e.ctrlKey && (e.key === "f" || e.key === "s")) { e.preventDefault(); miniDone?.(miniIn.value, true); }
  });
  miniIn.addEventListener("input", () => { if (miniLive) editor.find(miniIn.value, false); });

  // ---- help panel ----
  const help = $("helppanel");
  const showHelp = () => {
    if (!help.hidden) { help.hidden = true; return; }
    help.textContent = "Keys: " + (mapName === "home" ? "home row" : mapName) + (mapName === "home" ? ", " + currentLayout() + " layout" : "") + ". Press any key to close this panel.\n\nThe tutorial is under the ? button. You can also run the command tutorial.\n" + (mapName === "home" ? "\n" + BROWSER_NOTE + "\n" : "") + "\n" + helpLines(mapName).join("\n");
    help.hidden = false;
    const close = () => { help.hidden = true; window.removeEventListener("keydown", close, true); };
    window.addEventListener("keydown", close, true); // added during this keydown: the capture phase has passed, so it first fires on the next key
  };

  // ---- settings, AI, pictures, theme ----
  const settingsEl = $("settings");
  const settingsPanel = createSettingsPanel(settingsEl, () => { settingsPanel.hide(); editor.view.focus(); }, { keys: () => mapName, setKeys: chooseKeys });
  const sympy = new WorkerSympy(rel("sympy-worker.js"));
  sympy.onProgress = (t) => { if (t) setStatus("Python for SymPy: " + t.replace(/^Loading /, "loading ").replace(/\.*$/, "...")); else upd(); };
  const ai = createAiUi(editor, $("aipanel"), sympy, {
    openSettings: (focus, note) => settingsPanel.show(focus, note),
    ask: (label, done) => ask(label, (v) => done(v)),
    status: setStatus,
  });
  $("b-ai").onclick = () => { editor.runCommand("simplify"); };
  $("b-settings").onclick = () => { if (settingsEl.hidden) settingsPanel.show(); else settingsPanel.hide(); };
  themeListeners.push(() => editor.rerender());

  const imgFile = $("f-img") as HTMLInputElement;
  const insertImages = async (files: File[]) => {
    const lines: string[] = [];
    for (const f of files) {
      try {
        setStatus("Preparing the picture...");
        const p = await prepareImage(f);
        lines.push(imageLine(await putImage(p.blob, p.w, p.h), p.w));
      } catch (e) { setStatus("mathed could not use that picture: " + (e as Error).message); }
    }
    if (!lines.length) return;
    const v = editor.view, st = v.state, line = st.doc.lineAt(st.selection.main.head);
    const text = lines.join("\n");
    // an empty line stays where it is, below the pictures; otherwise the pictures go under the current line
    const ch = line.text === "" ? { from: line.from, insert: text + "\n" } : { from: line.to, insert: "\n" + text + "\n" };
    v.dispatch({ changes: ch, selection: { anchor: ch.from + ch.insert.length }, userEvent: "input.image", scrollIntoView: true });
    setStatus(lines.length > 1 ? `${lines.length} pictures inserted` : "Picture inserted");
    v.focus();
  };
  $("b-img").onclick = () => imgFile.click();
  imgFile.onchange = () => { const fs = [...(imgFile.files ?? [])]; imgFile.value = ""; if (fs.length) void insertImages(fs); };
  window.addEventListener("mathed-images", ((e: CustomEvent) => void insertImages(e.detail.files)) as EventListener);

  // ---- focus mode: fullscreen + Keyboard Lock ----
  const lockEl = $("keylock");
  const kb = (navigator as any).keyboard;
  const canLock = !!(kb && typeof kb.lock === "function" && document.documentElement.requestFullscreen);
  const focusState = { supported: canLock, locked: false, error: "" };
  // The hint about focus mode is for every home-row user (QWERTY and Dvorak): it takes over every key. Plain and vim never see it.
  const showLock = () => {
    const home = mapName === "home";
    const hits = home ? reservedHits().filter((h) => !h.includes("S-")) : [];
    const alts = ["M-S-KeyK", "M-S-KeyL"].map((n) => chordLabel(n));
    lockEl.classList.toggle("on", focusState.locked);
    const alt = alts.join(" and ");
    const why = hits.length ? `. Without it, the browser keeps ${hits.join(" ")}. ${alt} do the same` : "";
    lockEl.textContent = !home ? ""
      : focusState.locked ? "focus mode: every key reaches the editor"
      : canLock ? `focus mode (F11) captures every key${why}` + (focusState.error ? " (" + focusState.error + ")" : "")
      : `no keyboard lock in this browser${hits.length ? `. The browser keeps ${hits.join(" ")}. ${alt} do the same` : ""}`;
  };
  const enterFocus = async () => {
    focusState.error = "";
    if (!canLock) { showLock(); return; }
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      await kb.lock();
      focusState.locked = true;
    } catch (err) {
      focusState.error = String((err as Error)?.message ?? err).slice(0, 60);
      focusState.locked = false;
    }
    showLock();
  };
  const leaveFocus = async () => {
    try { kb?.unlock?.(); } catch { /* nothing to release */ }
    focusState.locked = false;
    if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch { /* already out */ } }
    showLock();
  };
  const toggleFocus = () => (focusState.locked || document.fullscreenElement ? leaveFocus() : enterFocus());
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) { try { kb?.unlock?.(); } catch { /* */ } focusState.locked = false; showLock(); } });
  $("b-focus").onclick = () => { toggleFocus(); editor.view.focus(); };
  showLock();

  // ---- footer hints, follow the keymap and the layout ----
  const hintsEl = $("hints");
  const showHints = () => {
    const pre = prefixLabel(mapName), pal = label("palette", mapName);
    hintsEl.textContent = ["/ fraction", "^ _ script slots", "left and right move by symbol", "up and down move by what is on screen", "Tab goes to the next slot",
      `${pre} ? all keys`, ...(pal ? [pal + " commands"] : []), "> at the start of a line makes prose"].join("   ");
  };
  keyListeners.push(showLock, showHints);
  layoutListeners.push(showLock, showHints);
  showHints();

  // ---- toolbar menus (File, View): keyboard accessible, themed, never wrap the bar ----
  document.querySelectorAll<HTMLElement>(".dd").forEach((dd) => {
    const btn = dd.querySelector(".ddb") as HTMLButtonElement, m = dd.querySelector(".ddm") as HTMLElement;
    const items = () => [...m.querySelectorAll<HTMLButtonElement>("button")];
    const close = (refocus = false) => { m.hidden = true; btn.setAttribute("aria-expanded", "false"); if (refocus) btn.focus(); };
    const openIt = (focusFirst: boolean) => {
      document.querySelectorAll<HTMLElement>(".ddm").forEach((o) => { if (o !== m) o.hidden = true; });
      const r = btn.getBoundingClientRect();
      m.style.left = Math.min(r.left, innerWidth - 190) + "px"; m.style.top = r.bottom + 2 + "px";
      m.hidden = false; btn.setAttribute("aria-expanded", "true");
      if (focusFirst) items()[0]?.focus();
    };
    btn.onclick = () => { if (m.hidden) openIt(false); else close(); };
    btn.onkeydown = (e) => { if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") { e.preventDefault(); openIt(true); } else if (e.key === "Escape") close(); };
    m.onkeydown = (e) => {
      const it = items(), i = it.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown") { e.preventDefault(); it[(i + 1) % it.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); it[(i - 1 + it.length) % it.length].focus(); }
      else if (e.key === "Escape") { e.preventDefault(); close(true); }
      else if (e.key === "Tab") close();
    };
    m.addEventListener("click", () => close());
    document.addEventListener("mousedown", (e) => { if (!m.hidden && !dd.contains(e.target as Node)) close(); });
  });

  // ---- drawing ----
  const drawBtn = $("b-draw"), eraseBtn = $("b-erase");
  const showInk = () => { drawBtn.setAttribute("aria-pressed", String(inkState.draw)); eraseBtn.setAttribute("aria-pressed", String(inkState.erase)); };
  inkState.listeners.push(showInk);
  drawBtn.onclick = () => { setInk({ draw: !inkState.draw }); editor.view.focus(); };
  eraseBtn.onclick = () => { setInk({ erase: !inkState.erase }); editor.view.focus(); };
  showInk();

  const prefixEl = $("prefix");
  window.addEventListener("mathed-prefix", ((e: CustomEvent) => {
    prefixEl.hidden = !e.detail.on;
    prefixEl.textContent = e.detail.key + "-";
  }) as EventListener);

  window.addEventListener("mathed-ui", ((e: CustomEvent) => {
    switch (e.detail.cmd) {
      case "save": save(); break;
      case "open": open(); break;
      case "help": showHelp(); break;
      case "focus-mode": toggleFocus(); break;
      case "search": ask("search:", (v, live) => { if (v) editor.find(v, true); if (live) return; }, { live: true }); break;
      case "goto-line": ask("go to line:", (v) => { if (v) editor.gotoLine(parseInt(v, 10)); }); break;
      case "palette": ask("command:", (v) => { if (v && COMMANDS[v]) editor.runCommand(v); }, { list: Object.keys(COMMANDS) }); break;
      case "settings": settingsPanel.show(); break;
      case "draw-toggle": setInk({ draw: !inkState.draw }); break;
      case "erase-toggle": setInk({ erase: !inkState.erase }); break;
      case "tutorial": openTutorial(); break;
      case "keys-home": case "keys-plain": case "keys-vim": chooseKeys(e.detail.cmd.slice(5) as KeymapName); setStatus("keys: " + (mapName === "home" ? "home row" : mapName)); break;
      case "insert-image": imgFile.click(); break;
      case "simplify": case "ai-ask": case "ai-here": case "ai-below": case "ai-replace": case "ai-copy": case "ai-cancel": ai.handle(e.detail.cmd); break;
    }
  }) as EventListener);

  settings.onGhosts.push((on) => { opts.ghosts = on; editor.rerender(); });
  settings.onShowMarkers.push((on) => { opts.markers = on; syncGutter(); setWidthFromPx(columnPx(parent)); editor.rerender(); });

  // One notion of text zoom: Ctrl +/-/0 and Ctrl+wheel (also a desktop trackpad pinch, which Chrome sends as Ctrl+wheel)
  // drive the editor's own zoom instead of the browser's page zoom. Touch pinch stays the browser's magnifier.
  window.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key === "=" || e.key === "+" ? "zoom-in" : e.key === "-" || e.key === "_" ? "zoom-out" : e.key === "0" ? "zoom-reset" : "";
    if (!k) return;
    e.preventDefault(); e.stopPropagation();
    editor.runCommand(k);
  }, true);
  window.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    editor.zoomBy(Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.01));
  }, { passive: false });

  setWidthFromPx(columnPx(parent)); editor.rerender(); // the column is known now (phone padding, scrollbars)

  let rt: number | undefined;
  window.addEventListener("resize", () => {
    clearTimeout(rt);
    rt = window.setTimeout(() => { setWidthFromPx(columnPx(parent)); editor.rerender(); editor.scrollToCaret(); }, 250);
  });

  const upd = () => {
    const s = latencyStats();
    status.textContent = s.n
      ? `typing: median ${s.median.toFixed(1)} ms, p95 ${s.p95.toFixed(1)} ms (n=${s.n})`
      : "ready";
  };
  latency.listeners.push(upd);
  window.addEventListener("mathed-error", ((e: CustomEvent) => {
    status.textContent = "does not compile: " + String(e.detail.error).slice(0, 120);
  }) as EventListener);
  store.ready.then(upd);
  const content = editor.view.contentDOM;
  content.addEventListener("blur", () => { window.setTimeout(() => { if (!editor.view.hasFocus && !document.querySelector("#mini:not([hidden]), #settings:not([hidden]) input:focus")) status.textContent = "click to type"; }, 50); });
  content.addEventListener("focus", () => { if (status.textContent === "click to type") upd(); });
  editor.view.focus();
  Object.assign(window, { __mathed: { editor, store, latency, latencyStats, focusState, phone, sympy, loaded: true, kb: { ...kblayout, KEYMAPS, COMMANDS }, tutorial: { renderTutorial, renderWelcome, exercises, placeholders }, docs, inkState, images: { getImage, putImage, prepareImage, withImages, extractImages }, sanitizeSvg, share: { encodeDoc, decodeDoc }, ink: { addInk, removeInk, inkField } } });
}
boot();
