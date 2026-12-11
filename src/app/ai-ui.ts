// The AI commands in the editor: what to send (mathed--ai-run), the result panel (mathed--preview-refresh), and
// accepting a result (mathed-accept-below / -here / -replace, mathed-copy-result). Behaviour follows mathed.el.
import { Buf, convertSlashes, lineKind, prose, tokens } from "../core";
import { AiError, Sympy, WorkerSympy, solve } from "./ai";
import { Editor, PX_PER_PT, aiState, docLets, srcFor, store } from "./editor";
import { settings } from "./settings";

/** mathed--relations: relations that can end a line waiting for its right-hand side. */
const RELATIONS = ["=", "<", ">", "<=", ">=", "!=", "=>", "<=>", "==>", "->", ":=", "approx", "equiv", "tilde.eq",
  "≤", "≥", "≠", "≈", "≡", "lt", "gt", "lt.eq", "gt.eq", "eq.not", "eq", "subset", "subset.eq",
  "supset", "supset.eq", "in", "in.not", "prop", "lt.double", "gt.double", "iff", "implies"];

/** mathed--before-relation: with the caret after a relation that ends the formula so far, as in `frac(x^2-1, x-1) = |`,
 * the columns [b, e) of the expression before that relation, back to the previous top-level relation. */
export function beforeRelation(line: string, col: number): [number, number] | null {
  const runs = prose(line) ?? [[0, line.length, "math"] as [number, number, "math"]];
  const run = runs.find((r) => r[2] === "math" && r[0] <= col && col <= r[1]);
  if (!run || line.slice(col, run[1]).trim() !== "") return null;
  const rb = run[0];
  const s = line.slice(rb, col).replace(/\s+$/, "");
  const toks = tokens(s);
  const relP = (t: [number, number, string]) => RELATIONS.includes(s.slice(t[0], t[1]));
  const last = toks[toks.length - 1];
  if (!last || !relP(last)) return null;
  let depth = 0, start = 0;
  for (const tok of toks.slice(0, -1)) {
    const text = s.slice(tok[0], tok[1]);
    if (tok[2] === "call") depth++;
    else if ("([{".includes(text) && text.length === 1) depth++;
    else if (")]}".includes(text) && text.length === 1) depth--;
    else if (depth === 0 && relP(tok)) start = tok[1];
  }
  let b = rb + start, e = rb + last[0];
  while (b < e && " \t".includes(line[b])) b++;
  while (e > b && " \t".includes(line[e - 1])) e--;
  return b < e ? [b, e] : null;
}

/** mathed--relation-p: a relation outside brackets and strings. */
export function relationP(s: string): boolean {
  let depth = 0;
  for (const [b, e, kind] of tokens(s)) {
    const text = s.slice(b, e);
    if (kind === "call") depth++;
    else if (["(", "[", "{"].includes(text)) depth++;
    else if ([")", "]", "}"].includes(text)) depth--;
    else if (depth === 0 && (["=", "<", ">", "<=", ">=", "!=", "=>", "<=>", "==>", "->", ":="].includes(text) ||
      (kind === "word" && ["approx", "equiv", "in", "subset", "lt", "gt"].includes(text)))) return true;
  }
  return false;
}

/** mathed--balanced-region on one line: grow [b, e) until its brackets and quotes balance. */
export function balancedRegion(line: string, b: number, e: number): [number, number] {
  const pairs: [number, number][] = [];
  const stack: number[] = [];
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { i++; while (i < line.length && line[i] !== '"') { if (line[i] === "\\") i++; i++; } }
    else if ("([{".includes(c)) stack.push(i);
    else if (")]}".includes(c) && stack.length) pairs.push([stack.pop()!, i]);
  }
  const inner = (p: number) => pairs.filter(([o, c]) => o < p && p <= c).sort((x, y) => y[0] - x[0])[0];
  for (let g = inner(b); g && g[1] + 1 < e; g = inner(b)) {
    b = g[0];
    while (b > 0 && /[\p{L}\p{N}.^_/]/u.test(line[b - 1])) b--;
  }
  for (let g = inner(e); g && g[0] >= b && e < line.length; g = inner(e)) e = g[1] + 1;
  return [b, e];
}

type Job = {
  ctl: AbortController; marks: { beg: number; end: number }; source: string; here: boolean; model: string;
  t0: number; secs: number; lines: string[] | null; msg: string; error: boolean; local: boolean;
};

export function createAiUi(editor: Editor, panel: HTMLElement, sympy: WorkerSympy, hooks: {
  openSettings(focus: "key", note: string): void; ask(label: string, done: (v: string | null) => void): void; status(t: string): void;
}) {
  const view = editor.view;
  let job: Job | null = null;

  const secs = () => ((job?.secs ?? 0) / 1000).toFixed(1);
  const mathKind = (l: string) => lineKind(l) === "math";

  const dismiss = () => {
    if (job) { job.ctl.abort(new AiError("cancelled", "cancel")); }
    job = null; aiState.active = false; panel.hidden = true; panel.innerHTML = "";
    editor.setAiMarks(null);
  };

  const key = (k: string, cmd: string) => `<button data-cmd="${cmd}">${k}</button>`;
  const draw = () => {
    if (!job) return;
    const j = job;
    let h = "";
    if (!j.lines) {
      h = `<div class="aip-msg${j.error ? " err" : ""}">${esc(j.msg)}</div><div class="aip-keys">${j.error ? key("Dismiss (Esc)", "ai-cancel") : key("Cancel (Esc)", "ai-cancel")}</div>`;
    } else {
      const lets = docLets(view.state);
      const items = j.lines.map((l) => {
        if (!mathKind(l) || !l.trim()) return `<div class="aip-line aip-text">${esc(l)}</div>`;
        const src = srcFor(l, lets);
        const r = store.get(src);
        if (!r) { void store.request(src, 5).then(() => draw()); return `<div class="aip-line aip-pending">${esc(l)}</div>`; }
        if (!r.ok) return `<div class="aip-line aip-text err">${esc(l)}</div>`;
        const m = r.render.meta;
        return `<div class="aip-line"><span class="aip-pic" style="width:${m.w * PX_PER_PT}px;height:${m.h * PX_PER_PT}px">${r.render.svg.replace(/<svg /, `<svg width="${m.w * PX_PER_PT}" height="${m.h * PX_PER_PT}" `)}</span></div>`;
      }).join("");
      const btns = [key("Insert below (C-e RET)", "ai-below"), key("At caret (C-e i)", "ai-here"), key("Replace (C-e r)", "ai-replace"), key("Copy (C-e w)", "ai-copy"), key("Dismiss (Esc)", "ai-cancel")];
      if (j.here) [btns[0], btns[1]] = [btns[1], btns[0]];
      h = `<div class="aip-lines">${items}</div><div class="aip-keys">${btns.join("")}<span class="aip-time">${j.local ? "computed here, no model" : secs() + " s, " + esc(j.model.replace(/^.*\//, ""))}</span></div>`;
    }
    panel.innerHTML = h;
    panel.hidden = false;
    panel.querySelectorAll<HTMLElement>("button").forEach((b) => b.onclick = (e) => { e.preventDefault(); handle(b.dataset.cmd!); view.focus(); });
  };
  // a compile that finished somewhere else may be one of our result lines
  const prevDone = store.onDone;
  store.onDone = (src, t0) => { prevDone(src, t0); if (job?.lines) draw(); };

  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

  /** mathed--ai-run */
  const run = async (instruction: string | null) => {
    const st = view.state, sel = st.selection.main;
    let b: number, e: number, here = false;
    const line = st.doc.lineAt(sel.head);
    if (!sel.empty) {
      const l1 = st.doc.lineAt(sel.from), l2 = st.doc.lineAt(sel.to);
      if (l1.number === l2.number) { const [rb, re] = balancedRegion(l1.text, sel.from - l1.from, sel.to - l1.from); b = l1.from + rb; e = l1.from + re; }
      else { b = sel.from; e = sel.to; }
    } else {
      const r = beforeRelation(line.text, sel.head - line.from);
      if (r) { b = line.from + r[0]; e = line.from + r[1]; here = true; } else { b = line.from; e = line.to; }
    }
    const text = st.doc.sliceString(b, e);
    if (!text.trim()) { hooks.status("Nothing to send."); return; }
    dismiss();
    const lets = docLets(st);
    const ctl = new AbortController();
    const model = settings.model;
    const j: Job = { ctl, marks: { beg: b, end: e }, source: text, here, model, t0: performance.now(), secs: 0, lines: null, msg: "", error: false, local: false };
    job = j; aiState.active = true;
    editor.setAiMarks(j.marks);
    j.msg = `${instruction ? "Working" : "Simplifying"} on ${model.replace(/^.*\//, "")}...`;
    draw();
    try {
      const r = await solve({ text, instruction: instruction ?? "simplify", defs: lets }, { key: settings.key, model, effort: settings.effort, sort: settings.sort },
        sympy, ctl.signal, (t) => { if (job === j) { j.msg = t; draw(); hooks.status(t); } });
      if (job !== j) return;
      j.secs = performance.now() - j.t0;
      j.local = r.local;
      j.lines = r.result.trim().split("\n").map((l) => l.trim()).filter((l) => l);
      if (!j.lines.length) { j.lines = null; j.error = true; j.msg = "failed: the answer is empty"; }
      hooks.status(j.lines ? (j.local ? "Result ready (computed here)" : "Result ready") : j.msg);
    } catch (err) {
      if (job !== j) return;
      const ae = err as AiError;
      if (ae.kind === "cancel") return;   // dismiss() already cleaned up
      if (ae.kind === "key") {
        job = null; aiState.active = false; panel.hidden = true; editor.setAiMarks(null);
        hooks.openSettings("key", "To use this command, paste an OpenRouter key here. Plain arithmetic, such as 1/8 + 3/8, works without a key.");
        return;
      }
      j.error = true; j.lines = null; j.msg = "failed: " + ae.message;
      hooks.status(j.msg);
    }
    draw();
  };

  // ---- accepting results ----

  /** Replace [from, to) with INSERT, then turn a/b into frac( on every line touched (mathed--convert-lines). The caret goes
   * to INSERT's offset CARET (default its end), kept in the same part by the slash conversion. */
  const splice = (from: number, to: number, insert: string, caret = insert.length) => {
    const doc = view.state.doc;
    const l0 = doc.lineAt(from), l1 = doc.lineAt(to);
    const pre = doc.sliceString(l0.from, from), post = doc.sliceString(to, l1.to);
    const region = pre + insert + post;
    const at = pre.length + caret;
    const out: string[] = [];
    let pos = 0, outLen = 0, caretOut = region.length;
    let found = false;
    for (const line of region.split("\n")) {
      const start = pos, end = pos + line.length;
      const inLine = !found && at >= start && at <= end;
      let text = line;
      const touched = (end > pre.length && start < pre.length + insert.length) || (start === end && start >= pre.length && start <= pre.length + insert.length);
      if (mathKind(line) && touched) {
        const bf = new Buf(line, inLine ? at - start : 0);
        convertSlashes(bf);
        text = bf.text;
        if (inLine) caretOut = outLen + bf.point;
      } else if (inLine) caretOut = outLen + (at - start);
      if (inLine) found = true;
      out.push(text); outLen += text.length + 1; pos = end + 1;
    }
    const text = out.join("\n");
    view.dispatch({ changes: { from: l0.from, to: l1.to, insert: text }, selection: { anchor: l0.from + caretOut }, userEvent: "input.ai", scrollIntoView: true });
  };

  const need = () => { if (!job?.lines) { hooks.status("No result to insert."); return null; } return job; };
  const finish = () => { dismiss(); view.focus(); };

  const below = () => {
    const j = need(); if (!j) return;
    let lines = j.lines!.slice();
    const marks = editor.aiMarks() ?? j.marks;
    const eol = view.state.doc.lineAt(marks.end).to;
    // Under an expression, the result continues the derivation: = ...
    if (!relationP(j.source) && lines[0].trim() && lineKind(lines[0]) === "math" && !relationP(lines[0])) lines[0] = "= " + lines[0];
    finish();
    splice(eol, eol, "\n" + lines.join("\n"));
  };
  const hereCmd = () => {
    const j = need(); if (!j) return;
    const lines = j.lines!.slice();
    finish();
    const st = view.state, head = st.selection.main.head, line = st.doc.lineAt(head);
    let first = lines[0];
    const before = st.doc.sliceString(line.from, head).replace(/[ \t]+$/, "");
    // After "... =", drop a relation the result starts with itself.
    if (/[=<>:]$/.test(before)) {
      const re = new RegExp("^(?:" + [...RELATIONS].sort((a, b) => b.length - a.length).map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")[ \\t]*");
      first = first.replace(re, "");
    }
    const prev = head > line.from ? st.doc.sliceString(head - 1, head) : "";
    const sp = head === line.from || " \t(".includes(prev) ? "" : " ";
    const rest = lines.slice(1);
    // the first line goes in at the caret; remarks and further lines go below the current line
    const tail = rest.length ? "\n" + rest.join("\n") : "";
    const doc = st.doc;
    const l = doc.lineAt(head);
    // one change: first text at the caret, the rest after the line end
    const after = doc.sliceString(head, l.to);
    splice(head, l.to, sp + first + after + tail, sp.length + first.length);
  };
  const replace = () => {
    const j = need(); if (!j) return;
    const m = editor.aiMarks() ?? j.marks;
    const lines = j.lines!.join("\n");
    finish();
    splice(m.beg, m.end, lines);
  };
  const copy = () => {
    const j = need(); if (!j) return;
    const t = j.lines!.join("\n");
    navigator.clipboard?.writeText(t).then(() => hooks.status("Copied: " + j.lines![0]), () => hooks.status("The browser did not allow copying."));
  };

  function handle(cmd: string) {
    switch (cmd) {
      case "simplify": void run(null); break;
      case "ai-ask": hooks.ask("do what:", (v) => { if (v && v.trim()) void run(v.trim()); }); break;
      case "ai-below": below(); break;
      case "ai-here": hereCmd(); break;
      case "ai-replace": replace(); break;
      case "ai-copy": copy(); break;
      case "ai-cancel": if (job) { dismiss(); hooks.status("AI request cancelled"); view.focus(); } break;
    }
  }
  return { handle, active: () => !!job };
}
