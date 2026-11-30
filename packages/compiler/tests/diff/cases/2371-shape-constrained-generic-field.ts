// A module-level object type's own type parameter bound to a shape (`Holder<V extends { name: string }>`), its field built
// from a generic function's value and from a literal: read through `.name`, `?.` and `??`, written, and handed back where
// the function's type parameter goes.
interface Holder<V extends { name: string }> {
  item?: V;
}

type Pair<V extends { name: string }> = { first: V; second: V | null };

function label<V extends { name: string }>(v: V): string {
  const h: Holder<V> = { item: v };
  return h.item?.name ?? 'none';
}

function keep<V extends { name: string }>(v: V): V {
  const h: Holder<V> = { item: v };
  return h.item ?? v;
}

function pair<V extends { name: string }>(a: V, b: V | null): string {
  const p: Pair<V> = { first: a, second: b };
  const was = `${p.first.name}+${p.second?.name ?? '-'}`;
  p.second = p.first;
  p.first = b ?? a;
  return `${was} ${p.first.name}+${p.second?.name} ${p.second === a}`;
}

const fixed: Holder<{ name: string }> = { item: { name: 'lit' } };
const empty: Holder<{ name: string }> = {};
const kept = { name: 'k' };

console.log(label({ name: 'q' }), fixed.item?.name, empty.item?.name ?? 'none');
console.log(keep(kept) === kept, keep(kept).name.toUpperCase());
console.log(pair({ name: 'a' }, { name: 'b' }), pair({ name: 'a' }, null));
