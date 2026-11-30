// Object literals with whole-number fields given where a generic function takes a generic object type, or its type
// parameter itself: each field a JavaScript number, compared with and read back as the same value held erased.
type Box<V> = { value: V };
type Pair<A, B> = { left: A; right: B };
type Point = { x: number; y: number };

function both<A, B>(p: Pair<A, B>, a: A, b: B): string {
  const l: A = p.left;
  const r: B = p.right;
  return `${l === a}/${r === b}/${String(l)}/${String(r)}`;
}

function nested<V>(b: Box<Box<V>>, d: V): string {
  const inner: Box<V> = b.value;
  const v: V = inner.value;
  return `${v === d}/${String(v)}`;
}

function whole<V>(v: V, d: V): string {
  return `${v === d}/${JSON.stringify(v)}`;
}

console.log(both({ left: 1, right: 2 }, 1, 2), both({ left: -1, right: 'r' }, -1, 'r'), both({ left: 1 + 1, right: (3) }, 2, 3));
console.log(nested({ value: { value: 4 } }, 4), nested({ value: { value: 0 } }, 0), nested<number>({ value: { value: 9 } }, 9));
const p: Point = { x: 1, y: 2 };
console.log(whole({ x: 1, y: 2 }, p), whole(p, p), whole<Point>({ x: 3, y: 4 }, { x: 3, y: 4 }));
