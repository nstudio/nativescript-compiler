// Object types whose field a type parameter bound to a primitive types (an interface's own, a function-declared
// interface's, one bound to a union of literals or to `boolean`), built from a generic function's value and from
// literals: read through the primitive's members, through `?.` and `??`, and handed back where the type parameter goes.
interface Box<V extends string> {
  item: V;
}

interface Maybe<V extends string> {
  item?: V;
}

interface Pick<K extends 'a' | 'b'> {
  key: K;
}

interface Flag<B extends boolean> {
  on: B;
}

function boxed<V extends string>(v: V): string {
  const b: Box<V> = { item: v };
  return b.item.toUpperCase() + b.item.length;
}

function counted<N extends number>(n: N): string {
  interface Slot {
    at: N;
  }
  const s: Slot = { at: n };
  return s.at.toFixed(1) + (s.at + 1);
}

function kept<V extends string>(v: V): V {
  const m: Maybe<V> = { item: v };
  return m.item ?? v;
}

function upper<V extends string>(v: V, has: boolean): string {
  const m: Maybe<V> = has ? { item: v } : {};
  return m.item?.toUpperCase() ?? 'none';
}

function picked<K extends 'a' | 'b'>(k: K): string {
  const p: Pick<K> = { key: k };
  return p.key.toUpperCase();
}

function flagged<B extends boolean>(b: B): string {
  const f: Flag<B> = { on: b };
  return f.on ? 'on' : 'off';
}

const fixed: Box<'lit'> = { item: 'lit' };
const empty: Maybe<string> = {};
console.log(boxed('hi'), counted(4), kept('k').length, upper('u', true), upper('u', false));
console.log(picked('b'), flagged(true), flagged(false), fixed.item.length, empty.item ?? 'none');
