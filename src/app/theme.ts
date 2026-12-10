// Dark / light / follow the system. The pictures are typst output, so the ink colour is part of the typst source
// (opts.fg and opts.dim of the core, which end up in the preamble); changing the theme therefore changes the cache key
// of every picture, and old pictures of the other theme stay cached for switching back.
import { opts } from "../core";
import { KEY } from "./docs";
import { ls } from "./storage";

export type ThemePref = "dark" | "light" | "system";
const INK = { dark: { fg: "#ebdbb2", dim: "#928374" }, light: { fg: "#282828", dim: "#7c6f64" } };
const LS = KEY + ":theme";

export const themePref = (): ThemePref => {
  const v = ls.get(LS);
  return v === "dark" || v === "light" ? v : "system";
};
export const effectiveTheme = (pref = themePref()): "dark" | "light" =>
  pref === "system" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : pref;

export const themeListeners: ((t: "dark" | "light") => void)[] = [];

/** Set the page theme and the typst ink. Returns the effective theme. */
export function applyTheme(pref: ThemePref, persist = false): "dark" | "light" {
  if (persist) { if (pref === "system") ls.remove(LS); else ls.set(LS, pref); }
  const t = effectiveTheme(pref);
  document.documentElement.dataset.theme = t;
  opts.fg = INK[t].fg;
  opts.dim = INK[t].dim;
  for (const l of themeListeners) l(t);
  return t;
}

// follow the system while the preference is "system"
matchMedia("(prefers-color-scheme: light)").addEventListener?.("change", () => { if (themePref() === "system") applyTheme("system"); });

// Accent colour (caret, headings, active buttons): a gruvbox hue, yellow by default. CSS does the rest via
// html[data-accent]; the pictures don't use it, so no re-render is needed.
export const ACCENTS = ["yellow", "green", "aqua", "blue", "purple", "orange", "red"] as const;
export type Accent = typeof ACCENTS[number];
const LSA = KEY + ":accent";
export const accentPref = (): Accent => {
  const v = ls.get(LSA) as Accent | null;
  return v && (ACCENTS as readonly string[]).includes(v) ? v : "yellow";
};
export function applyAccent(a: Accent = accentPref(), persist = false) {
  if (persist) { if (a === "yellow") ls.remove(LSA); else ls.set(LSA, a); }
  if (a === "yellow") delete document.documentElement.dataset.accent; else document.documentElement.dataset.accent = a;
}
applyAccent();
