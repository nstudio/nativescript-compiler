// What a generic function gives back where a whole-number literal or a number the kit gives bound its type parameter, or
// where only its result names the parameter: a JavaScript number, so arithmetic on it beside an integer literal, comparing
// it with an erased field's value, and passing it on to another generic function all agree.
type Box<V> = { value: V };

function id<V>(v: V): V {
  return v;
}

function same<V>(b: Box<V>, d: V): boolean {
  return b.value === d;
}

function or<V>(v: V | undefined, d: V): V {
  return v ?? d;
}

function pick<V>(c: boolean, a: V, b: V): V {
  return c ? a : b;
}

function wrap<V>(v: V): Box<V> {
  return { value: v };
}

function unwrap<V>(b: Box<V>): V {
  return b.value;
}

function half(): number {
  return id(7) / 2;
}

const r = id(3);
const s = pick(true, 1, 2);
console.log(r, r / 2, id(-5) / 2, id((7)) / 2, id(1 + 2) / 2, half());
console.log(same({ value: 3 }, id(3)), same(wrap(3), 3), same(wrap(id(3)), r), unwrap(wrap(5)) / 2);
console.log(or(undefined, 4) / 8, or(6, 4) / 4, s / 4, pick(false, 1, 2.5) / 2, pick(true, -1, 0) / 2);
console.log(id(id(9)) / 2, unwrap({ value: 11 }) / 2, same({ value: unwrap(wrap(2)) }, 2));
console.log(id('abc'.length) / 2, same({ value: 3 }, 'abc'.length), unwrap(wrap([4, 5].indexOf(5))) / 2, id(Math.floor(7 / 2)) / 2, same(wrap(Number('3')), 3));
