// A rest parameter typed by its function's own type parameter, given no rest arguments: an empty array of the type
// the call binds the parameter to, from the leading arguments, the type arguments, or nothing at all.
function count<V>(...xs: V[]): number {
  return xs.length;
}

function firstOr<V>(d: V, ...xs: V[]): V {
  return xs.length ? xs[0] : d;
}

function joined<K, V>(key: K, ...values: V[]): string {
  return `${String(key)}:${values.join('|')}`;
}

console.log(count(1, 2, 3), count('a'), count(), count<number>(), firstOr(0), firstOr('d', 'x'));
console.log(firstOr(0) + 1, firstOr('d').length, firstOr(true), joined('k'), joined(1), joined<string, number>('n'));
const none: string = firstOr('none');
console.log(none, count<string>(), count<{ a: number }>());
