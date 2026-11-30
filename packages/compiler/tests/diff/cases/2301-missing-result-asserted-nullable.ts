// A value its type says present but that is missing (a method's result that is an element past the end or a key not held,
// a variable holding one, an element read), asserted to a type admitting undefined or null (`as Item | undefined`,
// `as (Item & {…}) | null`): tested, and read through `?.`, as the undefined it is.
class Item {
  constructor(public name: string) {}
}
class Shelf {
  items: Item[] = [new Item('first')];
  byName: Record<string, Item> = { kept: new Item('kept') };
  at(i: number): Item {
    return this.items[i];
  }
  named(n: string): Item {
    return this.byName[n];
  }
}
const s = new Shelf();
const shown = (x: Item | null | undefined) => (x ? x.name : 'missing');
function check(i: number, n: string): string {
  const a = s.at(i) as Item | undefined;
  const b = s.named(n) as Item | null;
  const c = s.at(i) as (Item & { tag?: string }) | undefined;
  const d = s.named(n) as (Item & { tag?: string }) | null;
  const tag = (s.at(i) as (Item & { tag?: string }) | undefined)?.tag ?? 'untagged';
  return [shown(a), shown(b), c ? c.name + (c.tag ?? '') : 'none', d ? d.name : 'none', tag].join(' ');
}
function held(i: number): string {
  const x = s.at(i);
  const y = x as Item | undefined;
  const z = (s.items[i] as (Item & { tag?: string }) | null)?.tag ?? 'untagged';
  return `${y ? y.name : 'missing'} ${z}`;
}
console.log(check(0, 'kept'));
console.log(check(3, 'other'));
console.log(held(0), held(5));
