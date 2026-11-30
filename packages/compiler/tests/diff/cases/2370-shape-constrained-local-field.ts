// An object type declared in a generic function, its field typed by the function's type parameter bound to a shape
// (`V extends { name: string }`), built from the function's value: optional and required, read and called through
// `.name`, through `?.` and `??`, written, and handed back where the type parameter goes.
function label<V extends { name: string }>(v: V): string {
  interface Holder {
    item?: V;
  }
  const h: Holder = { item: v };
  return h.item?.name ?? 'none';
}

function shout<V extends { name: string }>(v: V): string {
  interface Holder {
    item: V;
    count: number;
  }
  const h: Holder = { item: v, count: 2 };
  return `${h.item.name.toUpperCase()}x${h.count}`;
}

function same<V extends { name: string }>(v: V): V {
  return v;
}

function swap<V extends { name: string }>(a: V, b: V): string {
  type Slot = { held?: V; other: V | undefined };
  const s: Slot = { other: undefined };
  const before = `${s.held?.name ?? 'empty'}/${s.other?.name ?? 'none'}`;
  s.held = a;
  s.other = same(s.held);
  s.held = b;
  const back: V = same(s.held);
  return `${before} ${s.held.name}/${s.other?.name} ${back === b} ${s.other === a} ${back.name.length}`;
}

function rename<V extends { name: string }>(v: V, to: string): string {
  interface Holder {
    item?: V;
  }
  const h: Holder = {};
  const missing = h.item?.name ?? 'none';
  h.item = v;
  if (h.item) h.item.name = to;
  if (h.item) h.item.name += '!';
  return `${missing} ${v.name} ${h.item?.name} ${h.item === v}`;
}

console.log(label({ name: 'q' }), shout({ name: 'r' }));
console.log(swap({ name: 'a' }, { name: 'b' }));
console.log(rename({ name: 'old' }, 'new'));
