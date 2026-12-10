// Runs before the page is drawn, so the theme and accent are right from the first frame. A separate file (not inline)
// because the Content-Security-Policy in index.html allows scripts from this site only.
try {
  var t = localStorage.getItem("mathed-web:doc:theme");
  document.documentElement.dataset.theme = t === "light" || t === "dark" ? t : (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  var a = localStorage.getItem("mathed-web:doc:accent");
  if (a) document.documentElement.dataset.accent = a;
} catch (e) { document.documentElement.dataset.theme = "dark"; }
