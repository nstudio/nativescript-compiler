// A whole-number literal given where a generic function's parameter is its type parameter: a JavaScript number, as the
// same value read back from an erased field is, in every argument position and form.
type Box<V> = { value: V };

function same<V>(b: Box<V>, d: V): boolean {
  return b.value === d;
}

function read<V>(b: Box<V>, d: V): V {
  const v: V = b.value;
  return v ?? d;
}

function flipped<V>(d: V, b: Box<V>): string {
  const v: V = b.value;
  return `${String(v)}/${v === d}`;
}

function pair<A, B>(a: A, b: B, box: Box<A>, other: Box<B>): string {
  return `${box.value === a}/${other.value === b}/${String(a)}/${String(b)}`;
}

function maybe<V>(b: Box<V>, d?: V): string {
  return `${String(b.value ?? d)}/${b.value === d}`;
}

function nullable<V>(b: Box<V>, d: V | null): string {
  return `${d === null ? 'null' : String(d)}/${b.value === d}`;
}

function make<V>(f: () => V, d: V): string {
  const v: V = f();
  return `${String(v)}/${v === d}`;
}

enum Level {
  Low = 1,
  High,
}

const n = 3;
const m: number = 3;
const on = n > 2;

console.log(same({ value: 3 }, 3), read({ value: 3 }, 3));
console.log(flipped(3, { value: 3 }), flipped(-3, { value: -3 }), flipped(0, { value: 0 }));
console.log(same({ value: (3) }, (3)), same({ value: -(4) }, -(4)), same({ value: 1 + 2 }, 1 + 2), same({ value: 7 / 2 }, 7 / 2));
console.log(same({ value: n }, n), same({ value: m }, n), same({ value: n }, 3), read({ value: n }, n));
console.log(same<number>({ value: 3 }, 3), read<number>({ value: 5 }, 5), flipped<number>(2, { value: 2 }));
console.log(pair(1, 2, { value: 1 }, { value: 2 }), pair('a', 2, { value: 'a' }, { value: 2 }));
console.log(maybe({ value: 3 }, 3), maybe({ value: 4 }, -4), nullable({ value: 3 }, 3), nullable({ value: 0 }, 1));
console.log(same({ value: 3 }, on ? 3 : 4), same({ value: 4 }, on ? 3 : 4), same({ value: Level.High }, Level.High), read({ value: Level.Low }, Level.High));
console.log(make(() => 3, 3), make(() => -1, 1), make(() => (on ? 2 : 2.5), 2));
console.log(same({ value: 0x10 }, 16), same({ value: 1e3 }, 1000), same({ value: 2.5 }, 2.5), read({ value: 1e21 }, 1e21));
