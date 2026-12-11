// AI simplify, ported from mathed-ai.py (the Emacs backend): the same system prompt, the same `sympy` tool, the same
// request body (low reasoning effort, provider sort latency), up to 8 rounds of tool calls, and `clean` for the answer.
// The calls go from the browser straight to OpenRouter with the user's own key. SymPy runs in a Web Worker (Pyodide).

export const URL_CHAT = "https://openrouter.ai/api/v1/chat/completions";
export const MAX_ROUNDS = 8;
export const TOOL_TIMEOUT = 10_000;       // ms, as TOOL_TIMEOUT in mathed-ai.py
export const REQUEST_TIMEOUT = 120_000;   // ms, as timeout=120 there
export const DEFAULT_MODEL = "openai/gpt-6-luna";

export const SYSTEM = `You are the algebra engine of a math editor. The user selected some math, written in typst math syntax, and gives an instruction (default: simplify).

Typst math syntax reminders: no dollar signs; frac(a, b) or a/b for fractions; x^2, x_(i+1), sqrt(x), root(3, x); integral_0^1 f(x) dif x; sum_(k=1)^n; lim_(x -> 0); greek letters by name (alpha, pi); oo is infinity; dot is a centered product, times is a cross; multi-letter names need quotes ("sinc") unless they are typst names like sin, cos, log, exp; abs(x), norm(x); vec(a, b); mat(1, 2; 3, 4); text in quotes; one equation per line, chains like a = b = c are fine.

Work carefully. Use the sympy tool to compute and to check your answer (for example, that simplify(old - new) is 0) whenever there is any algebra to do. Assume symbols are complex unless the math says otherwise; if a simplification needs an assumption (x > 0, n an integer), state it.

Answer with ONLY typst math in the same syntax, no dollar signs, no code fences, no commentary. The FIRST line is the result and nothing else: it may be pasted straight after an "=" the user typed, so never append conditions to it, not even in parentheses. If you must state an assumption or a short remark, put it on its own line, with every English word in quotes, e.g. "for" x > 0 "and" x != 1 (a bare and/or would render as a logic symbol). If the selection is an equation or several lines, keep it in that shape (e.g. simplify both sides). If asked for steps, give one step per line, each starting with = or <=> as appropriate.`;

export const TOOLS = [{
  type: "function",
  function: {
    name: "sympy",
    description:
      "Evaluate one Python expression with every SymPy name in scope " +
      "(simplify, factor, expand, diff, integrate, limit, series, solve, Eq, " +
      "Matrix, oo, pi, E, I, ...). Any other name is a Symbol, so " +
      "\"factor(x**2 - y**2)\" just works; use Symbol('x', positive=True) " +
      "for assumptions. " +
      "Returns str() of the result, or the error.",
    parameters: {
      type: "object",
      properties: { expr: { type: "string", description: "A single Python expression." } },
      required: ["expr"],
    },
  },
}];

/** Strip fences and dollar signs a model might add anyway (`clean` in mathed-ai.py). */
export function clean(text: string): string {
  const lines = text.trim().split("\n").filter((l) => !l.trim().startsWith("```"));
  const out: string[] = [];
  for (let l of lines) {
    l = l.trim();
    if (l.startsWith("$") && l.endsWith("$") && l.length > 1) l = l.replace(/^\$+|\$+$/g, "").trim();
    out.push(l);
  }
  return out.filter((l) => l).join("\n");
}

export type AiSettings = { key: string; model: string; effort: string; sort: string };

export class AiError extends Error {
  constructor(msg: string, readonly kind: "key" | "cancel" | "other" = "other") { super(msg); }
}

/** The SymPy side: a Web Worker that is created on first use and replaced after a timeout or a cancel. */
export interface Sympy {
  run(expr: string, signal?: AbortSignal): Promise<string>;
  numeric(text: string, signal?: AbortSignal): Promise<string | null>;
}

export class WorkerSympy implements Sympy {
  private w: Worker | null = null;
  private next = 0;
  private pending = new Map<number, { ok: (v: any) => void; bad: (e: Error) => void }>();
  /** Progress text while Pyodide and SymPy load. */
  onProgress: (text: string | null) => void = () => {};
  loaded = false;
  /** Time limit for one tool call, ms (TOOL_TIMEOUT; a test may shorten it). */
  timeout = TOOL_TIMEOUT;
  constructor(private url: string) {}

  private spawn(): Worker {
    if (this.w) return this.w;
    const w = new Worker(this.url);
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "progress") { this.onProgress(m.text); return; }
      if (m.type === "ready") { this.loaded = true; this.onProgress(null); return; }
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error !== undefined) p.bad(new Error(m.error)); else p.ok(m.result);
    };
    w.onerror = (e) => this.fail(new Error("The Python worker failed: " + (e.message || "could not start")));
    this.w = w;
    return w;
  }
  private fail(err: Error) {
    for (const p of this.pending.values()) p.bad(err);
    this.pending.clear();
    this.kill();
  }
  /** Terminate the worker (a runaway computation, or a cancel). The next call starts a fresh one. */
  kill() {
    this.w?.terminate();
    this.w = null;
    this.loaded = false;
    this.onProgress(null);
  }
  private call(msg: Record<string, unknown>, timeout: number | null, signal?: AbortSignal): Promise<any> {
    if (signal?.aborted) return Promise.reject(new AiError("cancelled", "cancel"));
    const w = this.spawn();
    const id = ++this.next;
    return new Promise((ok, bad) => {
      let t: number | undefined;
      const done = () => { clearTimeout(t); signal?.removeEventListener("abort", onAbort); };
      const onAbort = () => { this.pending.delete(id); done(); this.kill(); bad(signal?.reason instanceof AiError ? signal.reason : new AiError("cancelled", "cancel")); };
      this.pending.set(id, { ok: (v) => { done(); ok(v); }, bad: (e) => { done(); bad(e); } });
      signal?.addEventListener("abort", onAbort);
      if (timeout !== null) t = window.setTimeout(() => {
        this.pending.delete(id); done(); this.kill();
        bad(new AiError(`timed out after ${timeout / 1000}s`));
      }, timeout);
      w.postMessage({ id, ...msg });
    });
  }
  /** Evaluate EXPR with a time limit; a worker that runs over is killed. Never throws for timeouts: returns the error text. */
  async run(expr: string, signal?: AbortSignal): Promise<string> {
    // The limit counts computing time only: wait for the (slow, first-time) load without a clock.
    await this.call({ type: "load" }, null, signal);
    try { return await this.call({ type: "eval", expr }, this.timeout, signal); }
    catch (e) { if (e instanceof AiError && (e.kind === "cancel" || signal?.aborted)) throw e; return "error: " + (e as Error).message; }
  }
  async numeric(text: string, signal?: AbortSignal): Promise<string | null> {
    await this.call({ type: "load" }, null, signal);
    try { return await this.call({ type: "numeric", text }, this.timeout, signal); }
    catch (e) { if (e instanceof AiError && e.kind === "cancel") throw e; return null; }
  }
}

// A cheap test in TypeScript for "could this be plain arithmetic?", so that Pyodide (about 10 MB) is only loaded for
// numeric() when it can answer, and a text that is plainly algebra goes to the model without a detour. The exact
// decision is numeric() itself, ported to Python in sympy-worker.js.
const NUM_WORDS = new Set(["frac", "sqrt", "root", "binom", "pi", "e", "dot", "times", "abs", "exp", "ln", "log", "sin", "cos", "tan",
  "integral", "sum", "dif", "d"]);
export function looksNumeric(text: string): boolean {
  const t = text.trim();
  if (!t || !/[0-9]/.test(t)) return false;
  const bounded = /^(integral|sum)_/.test(t);   // integral_a^b f dif x, sum_(k=1)^n: single letters are bound variables
  const words = t.match(/[A-Za-z]+/g) ?? [];
  if (!words.every((w) => (NUM_WORDS.has(w) && (bounded || !["integral", "sum", "dif", "d"].includes(w))) || (bounded && w.length === 1))) return false;
  return /^[0-9.+\-*/^()!,_=\s]*$/.test(t.replace(/[A-Za-z]+/g, ""));
}

function explain(status: number, body: any): string {
  const detail = String(body?.error?.message ?? body?.message ?? "").slice(0, 200);
  if (status === 401 || status === 403) return "OpenRouter did not accept the key (HTTP " + status + "). Check the key in Settings.";
  if (status === 402) return "The key has no credit left (HTTP 402). Add credit at openrouter.ai or raise the limit of the key.";
  if (status === 429) return "OpenRouter received too many requests (HTTP 429). Wait a moment and try again, or choose another model.";
  if (/tool/i.test(detail) && /(support|endpoint|enabled)/i.test(detail))
    return "This model does not support tool calls, and the sympy check needs them. Choose another model in Settings. (" + detail + ")";
  if (status === 404) return "OpenRouter has no such model, or no provider for it (HTTP 404). Choose another model in Settings." + (detail ? " (" + detail + ")" : "");
  return `OpenRouter error (HTTP ${status})${detail ? ": " + detail : ""}`;
}

async function chat(s: AiSettings, messages: any[], signal: AbortSignal): Promise<any> {
  let r: Response;
  try {
    r = await fetch(URL_CHAT, {
      method: "POST", signal,
      headers: { Authorization: "Bearer " + s.key, "Content-Type": "application/json", "X-Title": "mathed" },
      body: JSON.stringify({
        model: s.model, messages, tools: TOOLS,
        reasoning: { effort: s.effort || "low" },
        // route to whichever provider is answering fastest right now
        provider: { sort: s.sort || "latency" },
      }),
    });
  } catch (e) {
    if (signal.aborted) throw signal.reason instanceof AiError ? signal.reason : new AiError("cancelled", "cancel");
    throw new AiError("mathed could not reach openrouter.ai (network error). Check your connection.");
  }
  let body: any = null;
  try { body = await r.json(); } catch { /* not json */ }
  if (!r.ok) throw new AiError(explain(r.status, body));
  if (body?.error) throw new AiError(explain(Number(body.error.code) || 500, body));
  if (!body?.choices?.[0]?.message) throw new AiError("OpenRouter sent an answer with no message.");
  return body;
}

export type SolveResult = { result: string; local: boolean; rounds: number };

/** `solve` of mathed-ai.py. `onStatus` reports progress ("round 2: sympy ..."). */
export async function solve(
  req: { text: string; instruction?: string; defs?: string },
  s: AiSettings, sympy: Sympy, signal: AbortSignal, onStatus: (t: string) => void = () => {},
): Promise<SolveResult> {
  const instruction = req.instruction || "simplify";
  if (instruction === "simplify" && looksNumeric(req.text)) {
    onStatus("Checking if it is plain arithmetic...");
    const fast = await sympy.numeric(req.text, signal);
    if (fast !== null) return { result: fast, local: true, rounds: 0 };
  }
  if (!s.key) throw new AiError("no key", "key");
  let user = `Instruction: ${instruction}\n\nSelection:\n${req.text}`;
  if (req.defs) user += `\n\nDefinitions in the document (typst):\n${req.defs}`;
  const messages: any[] = [{ role: "system", content: SYSTEM }, { role: "user", content: user }];
  const model = s.model || DEFAULT_MODEL;
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(new AiError("The model took longer than 2 minutes, so mathed stopped waiting.")), REQUEST_TIMEOUT);
  const onAbort = () => ctl.abort(new AiError("cancelled", "cancel"));
  if (signal.aborted) onAbort(); else signal.addEventListener("abort", onAbort);
  try {
    for (let rnd = 0; rnd < MAX_ROUNDS; rnd++) {
      onStatus(rnd === 0 ? `asking ${model.replace(/^.*\//, "")}...` : `round ${rnd + 1}...`);
      const msg = (await chat({ ...s, model }, messages, ctl.signal)).choices[0].message;
      const calls: any[] = msg.tool_calls ?? [];
      if (!calls.length) return { result: clean(msg.content ?? ""), local: false, rounds: rnd + 1 };
      messages.push({ role: "assistant", content: msg.content, tool_calls: calls });
      for (const c of calls) {
        let result: string;
        try {
          const expr = JSON.parse(c.function.arguments).expr ?? "";
          onStatus("sympy: " + String(expr).slice(0, 60));
          result = await sympy.run(expr, ctl.signal);
        } catch (e) {
          if (e instanceof AiError && e.kind === "cancel") throw e;
          result = "error: " + (e as Error).message;
        }
        messages.push({ role: "tool", tool_call_id: c.id, content: result.slice(0, 4000) });
      }
    }
    throw new AiError(`The model gave no answer after ${MAX_ROUNDS} rounds`);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}
