// Rest parameters typed by a type parameter bound to class instances and object literals, unbounded and bounded by a
// class, read back through the call's result.
class Item {
  constructor(public name: string) {}
}

class Tagged extends Item {
  tag = '#';
}

function firstOr<V>(d: V, ...xs: V[]): V {
  return xs.length ? xs[0] : d;
}

function names<V extends Item>(...xs: V[]): string {
  return xs.map((x) => x.name).join(',');
}

function longest<V extends Item>(d: V, ...xs: V[]): V {
  return xs.reduce((a, b) => (b.name.length > a.name.length ? b : a), d);
}

console.log(firstOr(new Item('d'), new Item('a')).name, firstOr(new Item('only')).name);
console.log(firstOr({ k: 1 }, { k: 2 }).k, firstOr({ k: 3 }).k, firstOr({ k: 4, label: 'l' }, { k: 5, label: 'm' }).label);
console.log(names(new Item('x'), new Item('y')), names(), names(new Tagged('t'), new Item('i')));
const t = longest(new Tagged('ab'), new Tagged('abcd'), new Tagged('a'));
console.log(t.name, t.tag, longest(new Item('solo')).name);
const items = [new Item('p'), new Item('q')];
console.log(firstOr(items[0], items[1]) === items[1], firstOr(items[0]) === items[0]);
