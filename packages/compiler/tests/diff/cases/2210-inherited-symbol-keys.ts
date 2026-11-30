// A subclass's own symbol keys: its base's symbol-keyed fields, its own, and those script gave the object, each found
// by a registry walking them (core's properties keep a view's values under symbol keys).
const BASE = Symbol('base');
const OWN = Symbol('own');
const ADDED = Symbol('added');
const LATER = Symbol('later');

class Base {
  [BASE] = 1;
}

class Derived extends Base {
  [OWN] = 2;
}

class Plain extends Base {}

// Sorted: the order the keys were given in is not what this case checks.
const names = (o: object) => Object.getOwnPropertySymbols(o).map((s) => s.description).sort().join(',');
const d = new Derived();
(d as any)[ADDED] = 3;
console.log(names(d));
(d as any)[LATER] = 4;
console.log(names(d), Object.getOwnPropertySymbols(d).map((s) => (d as any)[s]).sort().join(','));

const p = new Plain();
(p as any)[ADDED] = 5;
console.log(names(p), names(new Base()));

const registry = new Map<string, symbol>([['added', ADDED], ['later', LATER]]);
let applied = 0;
for (const s of Object.getOwnPropertySymbols(d)) if (registry.get(s.description ?? '') === s) applied += (d as any)[s];
console.log(applied);
