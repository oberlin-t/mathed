// localStorage and sessionStorage, made safe. A browser may refuse the storage object itself (cookies and site data
// blocked), refuse single writes (quota), or have it full. Each store keeps what could not be written in memory, so the
// page behaves as if it had been saved until the tab closes, and `storageState` tells the UI to warn the user once.
export type StoreProblem = "" | "quota" | "blocked";
export const storageState = {
  problem: "" as StoreProblem,
  listeners: [] as (() => void)[],
  note(p: StoreProblem) { if (this.problem !== p) { this.problem = p; for (const f of this.listeners) f(); } },
};

export interface SafeStore {
  get(k: string): string | null;
  /** True when the value is stored for good; false when it only lives in memory for this tab. */
  set(k: string, v: string): boolean;
  remove(k: string): void;
  keys(): string[];
}

function make(backing: () => Storage): SafeStore {
  const mem = new Map<string, string | null>();   // writes that did not reach the real storage (null: a removal that did not)
  const real = (): Storage | null => { try { return backing(); } catch { return null; } };
  return {
    get(k) {
      if (mem.has(k)) return mem.get(k) ?? null;
      try { return real()?.getItem(k) ?? null; } catch { return null; }
    },
    set(k, v) {
      const s = real();
      if (!s) { mem.set(k, v); storageState.note("blocked"); return false; }
      try { s.setItem(k, v); mem.delete(k); if (!mem.size && storageState.problem === "quota") storageState.note(""); return true; }
      catch { mem.set(k, v); storageState.note("quota"); return false; }
    },
    remove(k) {
      const s = real();
      if (s) { try { s.removeItem(k); mem.delete(k); return; } catch { /* fall through */ } }
      mem.set(k, null);
    },
    keys() {
      const out = new Set<string>();
      try { const s = real(); if (s) for (let i = 0; i < s.length; i++) out.add(s.key(i)!); } catch { /* none */ }
      for (const [k, v] of mem) { if (v === null) out.delete(k); else out.add(k); }
      return [...out];
    },
  };
}

export const ls = make(() => window.localStorage);
export const ss = make(() => window.sessionStorage);

/** A visitor from before the current defaults (keymap plain, drawing off): they have documents and never got the
 * "defaults" mark that every newer first run writes. Such a visitor keeps the old defaults for anything they never chose. */
export const legacyUser = (() => {
  try {
    const has = ls.get("mathed-web:doc:index") !== null || ls.get("mathed-web:doc") !== null;
    return has && ls.get("mathed-web:doc:defaults") === null;
  } catch { return false; }
})();
export const markDefaults = () => { if (!legacyUser) ls.set("mathed-web:doc:defaults", "2"); };
