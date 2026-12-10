// The first document of a new visitor: a few things to look at, a few tips, and an empty line to try on.
export const WELCOME = `# Welcome to mathed
sum_(n=1)^oo 1/n^2 = pi^2/6
integral_0^1 x^2 dif x = 1/3
f(x) = cases(x^2 & quad x >= 0, -x & quad x < 0)
mat(1, 2; 3, 4)^(-1) = 1/(-2) mat(4, -2; -3, 1)
frac(1, 1 + frac(1, 1 + frac(1, x))) = (x + 1)/(2x + 1)
> The terms a_n tend to 0 when n grows, because abs(a_n) <= 1/n.
>> Every line is math as typst writes it, and it is typeset while you type.

# A few tips
>> Two letters side by side are a product: type xy and you get x times y.
>> / makes a fraction and Tab moves on to the next slot.
>> ^ and _ open a superscript and a subscript.
>> A line that starts with > and a space is prose, with the math inside it typeset.
>> Try it on the empty line below.

>> The tutorial is under the ? button. To try the home-row keys, open Settings and choose Keys, or press C-e and then h.
`;
// the caret goes to the empty line (the line after "Try it on the empty line below.")
export const WELCOME_CARET_LINE = 16;
