// Web Worker: Pyodide (CPython in WebAssembly) plus SymPy, loaded from the jsDelivr CDN on the first request.
// The Python part is a port of the tool function and numeric() of mathed-ai.py (the Emacs backend).
// Messages in:  {id, type: "eval", expr} | {id, type: "numeric", text}
// Messages out: {type: "progress", text} while loading, {type: "ready"}, {id, result} or {id, error}.
// Web Worker: Pyodide (CPython in WebAssembly) plus SymPy, served from this site (pyodide/, pinned, see build.ts), loaded
// on the first request. Nothing is fetched from a CDN, so no third party's code runs here.
// The Python part is a port of the tool function and numeric() of mathed-ai.py (the Emacs backend). The model's
// expression is NOT run with eval on text: it is parsed with `ast`, checked against a whitelist (see _check), and only
// then compiled and evaluated with empty builtins.
// Messages in:  {id, type: "eval", expr} | {id, type: "numeric", text} | {id, type: "load"}
// Messages out: {type: "progress", text} while loading, {type: "ready"}, {id, result} or {id, error}.
const PYODIDE = new URL("pyodide/", self.location.href).href;

const PY = String.raw`
import ast, re, types
import sympy

# Names of SymPy that are not offered: they evaluate text, or reach outside the expression.
_BLOCK = {"lambdify", "implemented_function", "parse_expr", "sympify", "S", "init_session", "init_printing", "preview",
          "doctest", "test", "var", "run_all_tests", "interactive", "evaluate", "timed", "ordered", "public",
          "pager_print", "print_python", "print_ccode", "print_fcode", "print_gtk", "pprint_nodes",
          "pprint_try_use_unicode", "pretty_try_use_unicode", "print_mathml", "print_latex", "preview", "ccode", "rcode", "cxxcode",
          "fcode", "jscode", "julia_code", "mathematica_code", "octave_code", "rust_code", "smtlib_code", "glsl_code", "maple_code",
          "pycode", "python", "dotprint", "textplot", "plot", "plot_implicit",
          "plot_parametric", "plot3d", "plot3d_parametric_line", "plot3d_parametric_surface", "autowrap", "binary_function", "ufuncify"}

def _safe_sympify(a, *args, **kw):
    if isinstance(a, str):
        return _eval_text(a)
    return sympy.sympify(a)

class _SProxy:
    """S: S.Half, S.Infinity ... and S(text), where the text goes through the same whitelist."""
    def __call__(self, a):
        return _safe_sympify(a)
    def __getattr__(self, n):
        if n not in _S_ATTRS:
            raise AttributeError(n)
        return getattr(sympy.S, n)

_S_ATTRS = {"Half", "Infinity", "NegativeInfinity", "Zero", "One", "NegativeOne", "Pi", "Exp1", "ImaginaryUnit", "EmptySet",
            "Reals", "Integers", "Naturals", "Naturals0", "Complexes", "UniversalSet", "NaN", "ComplexInfinity", "true", "false",
            "GoldenRatio", "EulerGamma", "Catalan", "TribonacciConstant"}

class _Names(dict):
    """SymPy's names, plus a Symbol for any other name the expression uses."""
    def __missing__(self, name):
        return sympy.Symbol(name)

_NS = {k: getattr(sympy, k) for k in dir(sympy)
       if not k.startswith("_") and k not in _BLOCK and not isinstance(getattr(sympy, k), types.ModuleType)}
_NS["sympify"] = _safe_sympify
_NS["S"] = _SProxy()

# Attributes (methods and properties) an expression may use. Anything else, and every name with a leading
# underscore, is refused. is_* properties are fine too.
_ATTRS = {"subs", "xreplace", "doit", "simplify", "expand", "factor", "evalf", "n", "rewrite", "series", "diff", "integrate",
          "limit", "collect", "cancel", "together", "apart", "trigsimp", "powsimp", "radsimp", "nsimplify", "as_numer_denom",
          "as_real_imag", "as_expr", "as_poly", "as_coefficients_dict", "as_independent", "coeff", "coeffs", "equals", "expand_trig",
          "expand_log", "expand_power_exp", "args", "func", "free_symbols", "rhs", "lhs", "T", "H", "det", "inv", "transpose",
          "eigenvals", "eigenvects", "rank", "row", "col", "shape", "rows", "cols", "p", "q", "tolist", "applyfunc", "nullspace",
          "rref", "diagonalize", "charpoly", "trace", "norm", "dot", "cross", "adjugate", "conjugate", "exp", "is_zero", "atoms",
          "has", "count_ops", "degree", "roots", "solve", "solveset", "refine", "round", "floor", "ceiling", "real", "imag",
          "numerator", "denominator", "intersect", "union", "complement", "contains", "inf", "sup", "evalf", "taylor", "as_dict",
          "all_coeffs", "LC", "LM", "LT", "factor_list", "sqf", "primitive", "separate", "radsimp", "ratsimp", "combsimp",
          "gammasimp", "hypersimp", "logcombine", "expand_complex", "expand_func", "expand_mul", "expand_multinomial",
          "is_commutative", "gcd", "lcm", "subs", "replace", "match", "find", "extract_multiplicatively", "could_extract_minus_sign",
          "as_leading_term", "leadterm", "removeO", "nth", "limit", "dir", "jacobian", "hessian", "wronskian", "gradient"}

_BIN = (ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.Mod, ast.FloorDiv, ast.MatMult, ast.BitXor, ast.BitAnd, ast.BitOr, ast.LShift, ast.RShift)
_UN = (ast.UAdd, ast.USub, ast.Not, ast.Invert)
_CMP = (ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE)
_STR_OK = re.compile(r"[A-Za-z0-9_ ,:+\-]{0,200}")

def _check(n):
    """Raise ValueError unless the tree N is built only from allowed pieces."""
    t = type(n)
    if t is ast.Expression:
        _check(n.body)
    elif t is ast.Constant:
        v = n.value
        if isinstance(v, str):
            if not _STR_OK.fullmatch(v) or "__" in v:
                raise ValueError("this text is not allowed as a string")
        elif not isinstance(v, (int, float, complex, bool, type(None))):
            raise ValueError("this constant is not allowed")
    elif t is ast.Name:
        if n.id.startswith("_"):
            raise ValueError("names may not start with an underscore")
    elif t is ast.BinOp:
        if not isinstance(n.op, _BIN):
            raise ValueError("operator not allowed")
        _check(n.left); _check(n.right)
    elif t is ast.UnaryOp:
        if not isinstance(n.op, _UN):
            raise ValueError("operator not allowed")
        _check(n.operand)
    elif t is ast.BoolOp:
        for v in n.values:
            _check(v)
    elif t is ast.Compare:
        if not all(isinstance(o, _CMP) for o in n.ops):
            raise ValueError("comparison not allowed")
        _check(n.left)
        for c in n.comparators:
            _check(c)
    elif t is ast.Call:
        _check(n.func)
        for a in n.args:
            if isinstance(a, ast.Starred):
                raise ValueError("starred arguments are not allowed")
            _check(a)
        for k in n.keywords:
            if k.arg is None or k.arg.startswith("_"):
                raise ValueError("keyword arguments must be plain names")
            _check(k.value)
    elif t is ast.Attribute:
        a = n.attr
        if isinstance(n.value, ast.Name) and n.value.id == "S" and a in _S_ATTRS:
            return
        if a.startswith("_") or not (a in _ATTRS or re.fullmatch(r"is_[a-z_]+", a)):
            raise ValueError("attribute not allowed: " + a)
        _check(n.value)
    elif t is ast.Subscript:
        _check(n.value); _check(n.slice)
    elif t is ast.Slice:
        for x in (n.lower, n.upper, n.step):
            if x is not None:
                _check(x)
    elif t in (ast.Tuple, ast.List, ast.Set):
        for e in n.elts:
            _check(e)
    elif t is ast.Dict:
        for k, v in zip(n.keys, n.values):
            if k is None:
                raise ValueError("dict unpacking is not allowed")
            _check(k); _check(v)
    else:
        raise ValueError(t.__name__ + " is not allowed")

def _eval_text(expr):
    if len(expr) > 4000:
        raise ValueError("expression too long")
    tree = ast.parse(expr.strip(), mode="eval")
    _check(tree)
    return eval(compile(tree, "<sympy>", "eval"), {"__builtins__": {}}, _Names(_NS))

def run_sympy(expr):
    try:
        return str(_eval_text(expr))
    except Exception as e:  # report every failure back to the model
        return f"error: {type(e).__name__}: {e}"

_NUM_WORDS = {"frac", "sqrt", "root", "binom", "pi", "e", "dot", "times", "abs", "exp", "ln", "log",
              "sin", "cos", "tan"}
_NUM_OK = re.compile(r"[0-9.+\-*/^()!, \t]*")


def _operand(t, i):
    """The script operand of typst text T at I: a (group) or one atom.
    Returns (operand, index after it)."""
    while i < len(t) and t[i] == " ":
        i += 1
    if i < len(t) and t[i] == "(":
        d, j = 0, i
        while j < len(t):
            d += {"(": 1, ")": -1}.get(t[j], 0)
            if d == 0:
                return t[i + 1:j], j + 1
            j += 1
        raise ValueError
    m = re.match(r"-?[0-9.]+|[A-Za-z]+", t[i:])
    if not m:
        raise ValueError
    return m.group(0), i + m.end()


def _bounded(t):
    m = re.match(r"\s*(integral|sum)_", t)
    if not m:
        return None
    lo, i = _operand(t, m.end())
    if not t[i:].lstrip().startswith("^"):
        return None
    hi, i = _operand(t, t.index("^", i) + 1)
    body = t[i:].strip()
    if m.group(1) == "integral":
        d = re.fullmatch(r"(.*?)\s*(?:dif|d)\s*([A-Za-z])", body)
        if not d:
            return None
        return f"Integral(({d.group(1)}), ({d.group(2)}, ({lo}), ({hi})))", d.group(2)
    k = re.fullmatch(r"\s*([A-Za-z])\s*=\s*(.+)", lo)
    if not k:
        return None
    return f"Sum(({body}), ({k.group(1)}, ({k.group(2)}), ({hi})))", k.group(1)


def numeric(text):
    """Evaluate purely numeric typst math right here, no model. Returns typst lines, or None."""
    from sympy.parsing.sympy_parser import (parse_expr, standard_transformations,
                                            implicit_multiplication_application,
                                            convert_xor, factorial_notation, rationalize)
    t = text.strip()
    bound = set()
    try:
        b = _bounded(t)
    except (ValueError, IndexError):
        b = None
    if b:
        t, var = b
        bound = {var, "Integral", "Sum"}
    words = set(re.findall(r"[A-Za-z]+", t))
    if not t or not words <= (_NUM_WORDS | bound) or not _NUM_OK.fullmatch(re.sub(r"[A-Za-z]+", "", t)):
        return None
    if not re.search(r"[0-9]", t):
        return None
    py = re.sub(r"\bdot\b|\btimes\b", "*", t)
    names = {"frac": lambda a, b: a / b, "root": lambda n, x: sympy.root(x, n),
             "binom": sympy.binomial, "sqrt": sympy.sqrt, "abs": sympy.Abs, "exp": sympy.exp,
             "ln": sympy.log, "log": sympy.log, "pi": sympy.pi, "e": sympy.E,
             "Integral": sympy.Integral, "Sum": sympy.Sum,
             "sin": sympy.sin, "cos": sympy.cos, "tan": sympy.tan}
    for v in bound - {"Integral", "Sum"}:
        names[v] = sympy.Symbol(v)
    tr = standard_transformations + (rationalize, factorial_notation, convert_xor,
                                     implicit_multiplication_application)
    try:
        v = parse_expr(py, local_dict=names, transformations=tr).doit()
        if v.free_symbols:
            return None
        v = sympy.nsimplify(sympy.simplify(v))
    except Exception:
        return None
    decimal = "." in t
    def dec(x):
        s = f"{float(x):.10g}"
        return s
    if v.is_Integer:
        return str(v)
    if v.is_Rational:
        p, q = abs(v.p), v.q
        if decimal:
            return dec(v)
        return f"{'-' if v < 0 else ''}frac({p}, {q})\napprox {dec(v)}"
    if v.is_number and v.is_real:
        return f"approx {dec(sympy.N(v, 15))}" if decimal else None
    return None
`;

const post = (m) => self.postMessage(m);
let ready = null;
const LOAD_TIMEOUT = 60000;

async function loadOnce() {
  post({ type: "progress", text: "Loading Python (Pyodide)..." });
  if (!self.loadPyodide) importScripts(PYODIDE + "pyodide.js");
  const py = await self.loadPyodide({ indexURL: PYODIDE });
  post({ type: "progress", text: "Loading SymPy..." });
  await py.loadPackage("sympy", { messageCallback: (m) => post({ type: "progress", text: m }), errorCallback: () => {} });
  py.runPython(PY);
  post({ type: "ready" });
  return py;
}

/** Load once; a failure or a load over 60 s is retried once, and a failed load is not remembered (the next call tries again). */
function load() {
  if (ready) return ready;
  const attempt = () => Promise.race([
    loadOnce(),
    new Promise((_, bad) => setTimeout(() => bad(new Error("loading Python took longer than " + LOAD_TIMEOUT / 1000 + " s")), LOAD_TIMEOUT)),
  ]);
  ready = attempt().catch((e) => { post({ type: "progress", text: "Loading failed, trying again..." }); return attempt(); })
    .catch((e) => { ready = null; throw e; });
  return ready;
}

self.onmessage = async (e) => {
  const { id, type } = e.data;
  try {
    const py = await load();
    if (type === "eval") {
      post({ id, result: py.globals.get("run_sympy")(e.data.expr) });
    } else if (type === "numeric") {
      const r = py.globals.get("numeric")(e.data.text);
      post({ id, result: r === undefined || r === null ? null : String(r) });
    } else if (type === "load") post({ id, result: "ok" });
  } catch (err) {
    post({ id, error: String((err && err.message) || err) });
  }
};
