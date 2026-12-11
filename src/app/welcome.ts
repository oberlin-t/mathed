// The first document of a new visitor: a short showcase, a few tips and an empty line to try on. The tutorial follows it
// in the same document (see tutorial.ts, renderWelcome). {{command}} placeholders are filled in with the user's keys.
export const SHOWCASE = `# Welcome to mathed
sum_(n=1)^oo 1/n^2 = pi^2/6
integral_0^1 x^2 dif x = 1/3
f(x) = cases(x^2 & quad x >= 0, -x & quad x < 0)
mat(1, 2; 3, 4)^(-1) = 1/(-2) mat(4, -2; -3, 1)
frac(1, 1 + frac(1, 1 + frac(1, x))) = (x + 1)/(2x + 1)
> The terms a_n tend to 0 when n grows, because abs(a_n) <= 1/n.
>> Every line is math in typst syntax. mathed typesets it while you type.

# A few tips
>> Two letters side by side are a product. Type xy to get x times y.
>> Type / to make a fraction. Press Tab to go to the next slot.
>> Type ^ to open a superscript and _ to open a subscript.
>> A line that starts with > and a space is prose. mathed typesets the math inside it.
>> To try it, type on the empty line below.

>> To use the home-row keys, press {{plain:prefix}} and then h. The tutorial starts below, so scroll down or press the ? button.

`;
// the caret goes to the empty line (the line after "To try it, type on the empty line below.")
export const WELCOME_CARET_LINE = 16;
