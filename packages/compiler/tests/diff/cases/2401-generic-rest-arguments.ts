// Rest arguments of a rest parameter typed by its function's own type parameter: packed as an array of the type the call
// binds, so the call's result is that type. Whole-number literals among them bind it to a number, not an integer.
function firstOr<V>(d: V, ...xs: V[]): V {
  return xs.length ? xs[0] : d;
}

function first<V>(...xs: V[]): V | undefined {
  return xs[0];
}

function last<V>(...xs: V[]): V {
  return xs[xs.length - 1];
}

const n = firstOr(1, 2, 3);
console.log(n * 2, n / 4, firstOr(0, 7) / 2, firstOr(-1, -3), last(1, 2, 5) / 2);
const s = firstOr('d', 'x', 'y');
console.log(s.toUpperCase(), first(4, 5), first('s'), first<number>(), last('a', 'b').length);
const flag = last(true, false);
console.log(flag ? 'yes' : 'no', firstOr(1.5, 2.5) + 1, firstOr(3, 1 + 1) * 3);
let total = 0;
for (const v of [last(1, 2), last(3), firstOr(10)]) total += v;
console.log(total, total / 3);
