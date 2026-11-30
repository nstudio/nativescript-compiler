// An instance's own symbol keys in the order they were made: its base's field, its own class's field, then those
// script added to it later, unsorted.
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
const names = (o: object) =>
  Object.getOwnPropertySymbols(o)
    .map((s) => s.description)
    .join(',');
const d = new Derived();
(d as any)[ADDED] = 3;
console.log(names(d));
(d as any)[LATER] = 4;
console.log(names(d), Object.getOwnPropertySymbols(d).map((s) => (d as any)[s]).join(','));
console.log(names(new Derived()), names(new Base()));
