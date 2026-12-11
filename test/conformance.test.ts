// Conformance: the TS core must agree with mathed.el on the dumped corpus.
// Regenerate fixtures with `bun run dump` (needs emacs). See tools/dump.el.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  Buf, Session, backward, body, caretStops, closeGhosts, deleteBackward, deleteForward, forwardCommit, ghosts, loadNames, nextSlot, loadWords,
  markCols, marked, mathedInsert, opts, preamble, prose, stops, tokens,
  insidePair, letIndexOfError,
} from "../src/core";

const root = new URL("..", import.meta.url).pathname;
loadNames(JSON.parse(readFileSync(root + "public/names.json", "utf8")));
loadWords(readFileSync(root + "public/mathed-words.txt", "utf8"));
const fx = JSON.parse(readFileSync(root + "test/fixtures.json", "utf8"));

const flagNames: [number, string][] = [[1, "slash"], [2, "group"], [4, "den-group"], [8, "limit"]];
function snapshot(b: Buf) {
  const props: [number, string][] = [];
  for (const [f, n] of flagNames) b.flags.forEach((v, i) => { if (v & f && !insidePair(b.text, i)) props.push([i, n]); });
  props.sort((a, c) => a[0] - c[0] || (a[1] < c[1] ? -1 : 1));
  return { text: b.text, point: b.point, props };
}
const safe = <T,>(f: () => T): T | string => { try { return f(); } catch (e) { return "ERR " + e; } };

function runEdit(input: string) {
  const b = new Buf("", 0);
  const s = new Session(b);
  try {
    let i = 0;
    while (i < input.length) {
      const m = /^<(BS|DEL|L|R|TAB|HOME|END)>/.exec(input.slice(i));
      if (m) {
        switch (m[1]) {
          case "BS": deleteBackward(b); break;
          case "DEL": if (deleteForward(b) === "join") throw new Error("(end-of-buffer)"); break;
          case "L": backward(b); break;
          case "R": forwardCommit(b); break;
          case "TAB": nextSlot(b); break;
          case "HOME": b.point = 0; break;
          case "END": b.point = b.length; break;
        }
        s.postCommand();
        i += m[0].length;
      } else {
        const ch = [...input.slice(i)][0];
        mathedInsert(b, ch);
        s.postCommand();
        i += ch.length;
      }
    }
    return snapshot(b);
  } catch (e) { return { err: e instanceof Error ? e.message : String(e) }; }
}

// Emacs counts columns in characters; the core counts UTF-16 units. They differ only after an
// astral character (emoji, 𝔽), so the expected columns are mapped for lines that contain one.
const ASTRAL = /[\u{10000}-\u{10FFFF}]/u;
const colMap = (text: string) => { const m: number[] = []; let u = 0; for (const ch of text) { m.push(u); u += ch.length; } m.push(u); return m; };
function mapKey(k: string, v: any, text: string, out: string) {
  if (!ASTRAL.test(text) || v === null || typeof v === "string" && k !== "marked" && !/body|marked|Marked|Body/.test(k)) return v;
  const m = colMap(text);
  const fixStr = (x: string) => x.replace(/#mk\((\d+)\)/g, (_a, d) => `#mk(${m[+d] ?? d})`)
    .replace(/#mkw\(\(([\d, ]+),\)/g, (_a, l) => `#mkw((${l.split(", ").map((d: string) => m[+d] ?? d).join(", ")},)`);
  switch (k) {
    case "tokens": return v.map(([b, e, kind]: any) => [m[b], m[e], kind]);
    case "stops": case "markCols": case "caretStops": case "moveStops": return v.map((c: number) => m[c]);
    case "prose": return v.map(([b, e, kind]: any) => [m[b], m[e], kind]);
    case "ghosts": return v.map(([o, a, c]: any) => [m[o], m[a], c]);
    case "marked": case "body": case "markedNoGhost": case "bodyPlain": case "markedPlain": return typeof v === "string" ? fixStr(v) : v;
    default: return v;
  }
}
function mapState(st: any) {
  if (!st || st.err || !ASTRAL.test(st.text)) return st;
  const m = colMap(st.text);
  return { ...st, point: m[st.point], props: st.props.map(([i, n]: any) => [m[i], n]) };
}

const norm = (p: any) => (p === null ? null : p.map((r: any) => [...r]));

const tally: Record<string, { pass: number; fail: number; diffs: string[] }> = {};
const rec = (k: string, ok: boolean, msg: () => string) => {
  const t = (tally[k] ??= { pass: 0, fail: 0, diffs: [] });
  if (ok) t.pass++; else { t.fail++; t.diffs.push(msg()); }
};

describe("conformance with mathed.el", () => {
  const lines: any[] = fx.lines;
  for (const l of lines) {
    const inp = l.input;
    const got = {
      tokens: safe(() => tokens(inp)),
      stops: safe(() => stops(inp)),
      markCols: safe(() => markCols(inp)),
      caretStops: safe(() => caretStops(inp)),
      moveStops: safe(() => caretStops(inp, true)),
      prose: safe(() => norm(prose(inp))),
      marked: safe(() => marked(inp)),
      body: safe(() => body(inp)),
      ghosts: safe(() => ghosts(inp).map((g) => [g.open, g.at, g.closer.charCodeAt(0)])),
      closeGhosts: safe(() => closeGhosts(inp)),
      markedNoGhost: safe(() => { opts.ghosts = false; try { return marked(inp); } finally { opts.ghosts = true; } }),
      bodyPlain: safe(() => { opts.markers = false; try { return body(inp); } finally { opts.markers = true; } }),
      markedPlain: safe(() => { opts.markers = false; try { return marked(inp); } finally { opts.markers = true; } }),
      typed: safe(() => {
        const b = new Buf("", 0);
        const s = new Session(b);
        for (const c of inp) { mathedInsert(b, c); s.postCommand(); }
        return snapshot(b);
      }),
    };
    for (const k of ["tokens", "stops", "markCols", "caretStops", "moveStops", "prose", "marked", "body", "ghosts", "closeGhosts", "markedNoGhost", "bodyPlain", "markedPlain", "typed"] as const) {
      const want = k === "typed" ? mapState(l[k]) : mapKey(k, l[k], inp, k);
      const ok = JSON.stringify(want) === JSON.stringify(got[k]);
      rec(k, ok, () => `${JSON.stringify(inp)}\n   emacs: ${JSON.stringify(want)}\n   ts:    ${JSON.stringify(got[k])}`);
    }
  }
  {
    opts.markers = false;
    const plain = preamble("");
    opts.markers = true;
    opts.ghosts = false;
    const noGhost = preamble("");
    opts.ghosts = true;
    const got = [preamble(""), preamble("#let a = 1"), plain, noGhost];
    rec("preamble", JSON.stringify(fx.preambles) === JSON.stringify(got),
      () => `emacs: ${JSON.stringify(fx.preambles)}\n   ts:    ${JSON.stringify(got)}`);
  }
  for (const e of fx.edits) {
    const want = e.err ? { err: e.err } : mapState({ text: e.text, point: e.point, props: e.props });
    const got = runEdit(e.input);
    rec("edits", JSON.stringify(want) === JSON.stringify(got),
      () => `${JSON.stringify(e.input)}\n   emacs: ${JSON.stringify(want)}\n   ts:    ${JSON.stringify(got)}`);
  }

  test("report", () => {
    const lines2: string[] = [];
    for (const [k, t] of Object.entries(tally)) {
      lines2.push(`${k.padEnd(10)} ${t.pass}/${t.pass + t.fail}  (${((100 * t.pass) / (t.pass + t.fail)).toFixed(1)}%)`);
    }
    console.log("\n" + lines2.join("\n"));
    if (process.env.SHOW_DIFFS) for (const [k, t] of Object.entries(tally)) for (const d of t.diffs.slice(0, +process.env.SHOW_DIFFS)) console.log(`[${k}] ${d}`);
    expect(tally.stops.fail).toBe(0);
    expect(tally.body.fail).toBe(0);
  });
  for (const k of ["stops", "markCols", "caretStops", "moveStops", "prose", "marked", "body", "ghosts", "closeGhosts", "markedNoGhost", "bodyPlain", "markedPlain", "preamble", "typed", "edits"]) {
    test(`${k} agree`, () => { expect(tally[k]?.fail ?? 0).toBe(0); });
  }

  test("a bad #let is found by its error line", () => {
    const lets = "#let a = 1\n#let q = hat(f)\n#let z = 2";
    const lines = (preamble(lets) + "$ x $").split("\n");
    const at = lines.indexOf("#let q = hat(f)") + 1;
    expect(letIndexOfError(lets, at)).toBe(1);
    expect(letIndexOfError(lets, at - 5)).toBe(null);
    expect(letIndexOfError("", at)).toBe(null);
  });
  test("astral characters are one character", () => {
    const b = new Buf("> a😀");
    deleteBackward(b);
    expect(b.text).toBe("> a");
    const c = new Buf("a😀b", 1);
    expect(stops("a😀b")).toEqual([0, 1, 3, 4]);
    backward(c); expect(c.point).toBe(0);
    const d = new Buf("😀x", 0);
    deleteForward(d); expect(d.text).toBe("x");
  });
});
