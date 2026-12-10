// The demo document: heading, prose with inline math, and the usual formulas.
export const DEMO = `# Fourier series and a few formulas
// Type here. / makes a fraction, ^ and _ open slots, arrows move through the formula.
#let fhat = $hat(f)$
Let f in L^1(TT). Its Fourier coefficients are
fhat(n) = 1/(2pi) integral_(-pi)^pi f(x) e^(-i n x) dif x
and they tend to zero as the frequency grows:
lim_(abs(n) -> oo) fhat(n) = 0

# Series, sums and integrals
sum_(k=1)^n k = n(n+1)/2
sum_(n=0)^oo x^n/n! = e^x
integral_0^1 x^2 dx = 1/3
integral_(-oo)^oo e^(-x^2) dx = sqrt(pi)
product_(k=1)^n (1+x_k)

# Greek, products and spacing
e^(2piix)
2piix
isin(x)
alpha beta gamma
xy z
2*x
a  b

# Probability and linear algebra
P(A|B) = P(A sect B)/P(B)
E[X] = sum_x x P(X=x)
A = mat(1, 2; 3, 4)
det(A) = a d - b c
mat(a, b; c, d)^(-1) = 1/(a d - b c) mat(d, -b; -c, a)
x |-> x^2

# Prose lines
> a line that starts with "> " is always prose, with x^2 inline.
By the triangle inequality, abs(x+y) <= abs(x) + abs(y).
Hence the sequence converges to 0.
Assume f(x) = f(y). Then x = y.
`;
