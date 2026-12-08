// Array destructuring of untyped arrays with defaults and non-array iterables with rest patterns.
function takeWithDefault(raw: any[]): [number, string] {
  const [x = 23, y = 'fallback'] = raw;
  return [x, y];
}

function takeRest(iter: Iterable<number>): [number, number[]] {
  const [head, ...tail] = iter;
  return [head, tail];
}

console.log(takeWithDefault([]).join(','));
console.log(takeWithDefault([7]).join(','));
console.log(takeWithDefault([7, 'ok']).join(','));

const [h, rest] = takeRest(new Set([10, 20, 30]));
console.log(h, rest.join(','));
const [c0, ...chars] = 'abc';
console.log(c0, chars.join('-'));
