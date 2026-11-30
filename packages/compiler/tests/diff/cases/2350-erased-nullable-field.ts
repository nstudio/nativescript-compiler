// A generic object type's field typed by a type parameter and null or undefined (`value: V | null`), held erased:
// tested against null and undefined, strictly and loosely, by truthiness, `??` and `?.`, at module level and in a function.
type Entry<K, V> = { key: K; value: V | null };
type Slot<V> = { held: V | undefined; maybe?: V };

const zero: number = 0;
const one: number = 1;
const two: number = 2;
const three: number = 3;
const seven: number = 7;

function show<K, V>(e: Entry<K, V>, key: K, d: V): string {
  if (e.value === null) return `${String(key)}:empty`;
  return `${String(key)}:${String(e.value)}:${e.value === d}`;
}

function present<V>(e: Entry<string, V>, d: V): string {
  const strict = e.value !== null ? 'set' : 'unset';
  const loose = e.value == null ? 'nullish' : 'value';
  const undef = e.value === undefined ? 'undefined' : 'defined';
  const fell = e.value ?? d;
  return `${strict}/${loose}/${undef}/${e.value ? 'truthy' : 'falsy'}/${!e.value}/${String(fell)}`;
}

function fallback<V>(e: Entry<string, V>, d: V): V {
  return e.value ?? d;
}

function nameOf<V extends { name: string }>(e: Entry<string, V>, d: V): string {
  return `${e.value?.name ?? 'anon'}/${(e.value ?? d).name}`;
}

function chained<V>(e: Entry<string, V> | undefined, d: V): string {
  return `${String(e?.value)}/${String(e?.value ?? d)}/${e?.value === null}/${e?.value === undefined}/${e?.value == null}`;
}

function reset<V>(e: Entry<string, V>, next: V | null, d: V): string {
  const before = e.value === null;
  e.value = next;
  return `${before}->${e.value === null}/${e.value === undefined}/${String(e.value)}/${e.value ? 'truthy' : 'falsy'}/${String(e.value ?? d)}`;
}

function held<V extends { name: string }>(v: V | null, d: V): string {
  return `${v?.name ?? 'anon'}/${v ? 'truthy' : 'falsy'}/${d.name}`;
}

function slot<V>(s: Slot<V>, d: V): string {
  const held = s.held === undefined ? 'no-held' : `held=${String(s.held)}`;
  const maybe = s.maybe === undefined ? 'no-maybe' : `maybe=${String(s.maybe)}`;
  return `${held} ${maybe} ${String(s.held ?? d)} ${s.maybe == null} ${s.held === null} ${s.held ? 'truthy' : 'falsy'}`;
}

function local<V>(v: V | null, d: V): string {
  type Box = { value: V | null; label: string };
  const b: Box = { value: v, label: 'box' };
  const kind = b.value === null ? 'null' : b.value === undefined ? 'undefined' : 'value';
  const opt: Box | undefined = v === d ? undefined : b;
  return `${b.label}:${kind}:${b.value == null}:${b.value ? 'truthy' : 'falsy'}:${String(b.value ?? d)}:${String(opt?.value)}:${opt?.value === null}`;
}

function localSlot<V>(v: V | undefined, d: V): string {
  interface Holder {
    item?: V;
    or: V | null;
  }
  const h: Holder = { item: v, or: v ?? null };
  return `${h.item === undefined}|${h.or === null ? 'null' : String(h.or)}|${h.or == null}|${String(h.or ?? d)}|${h.or ? 'truthy' : 'falsy'}`;
}

console.log(show({ key: 'a', value: null }, 'a', one), show({ key: 'b', value: three }, 'b', three));
console.log(present({ key: 'a', value: null }, seven), present({ key: 'b', value: zero }, seven), present({ key: 'c', value: 'x' }, 'y'));
console.log(fallback({ key: 'a', value: null }, seven), fallback({ key: 'a', value: two }, seven), fallback({ key: 'a', value: '' }, 'd'));
console.log(nameOf({ key: 'a', value: null }, { name: 'd' }), nameOf({ key: 'a', value: { name: 'n' } }, { name: 'd' }));
console.log(chained(undefined, one), chained({ key: 'a', value: null }, one), chained({ key: 'a', value: 'v' }, 'w'));
console.log(reset({ key: 'a', value: one }, null, seven), reset({ key: 'b', value: null }, two, seven), reset({ key: 'c', value: 'x' }, '', 'd'));
console.log(held(null, { name: 'd' }), held({ name: 'n' }, { name: 'd' }));
console.log(slot({ held: undefined }, zero), slot({ held: one, maybe: two }, zero), slot({ held: '' }, 's'));
console.log(local(null, seven), local(three, seven), local('', 'd'), local(seven, seven));
console.log(localSlot(undefined, 'd'), localSlot('q', 'd'), localSlot(zero, one));
