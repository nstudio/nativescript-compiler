/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// URLSearchParams WinterTC API and dynamic Math[key] dispatch match Node on both backends.
const p = new URLSearchParams('a=1&b=two&a=3');
console.log(p.get('a'), p.get('b'), p.get('c'), p.has('a'), p.has('c'));
console.log(p.getAll('a').join(','));
p.append('b', 'four');
p.set('a', '9');
p.delete('missing');
console.log(p.toString());
const pairs: string[] = [];
for (const [k, v] of p.entries()) pairs.push(`${k}=${v}`);
console.log(pairs.join('|'));

const p2 = new URLSearchParams([['x', '10'], ['y', 'hello world']]);
console.log(p2.toString(), p2.get('y'));

function roundWith(method: 'floor' | 'ceil' | 'round' | 'trunc', n: number): number {
  const fn = Math[method];
  return fn(n);
}
console.log(roundWith('floor', 2.7), roundWith('ceil', 2.1), roundWith('round', 2.5), roundWith('trunc', -2.9));
