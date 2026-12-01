// Generic arrow functions whose type parameters are bound: to a class, to `string`, and to a shape that strings, arrays
// and object literals all have; and a generic function bound to a class, taken as a value.
class Named {
  constructor(readonly name: string) {}
}

const nameOf = <V extends Named>(v: V): string => v.name;
const pick = <V extends Named>(a: V, b: V): V => (a.name < b.name ? a : b);
const longer = <V extends string>(a: V, b: V): V => (a.length >= b.length ? a : b);
const len = <V extends { length: number }>(v: V): number => v.length;

function earlier<V extends Named>(a: V, b: V): V {
  return a.name < b.name ? a : b;
}
const chosen: (a: Named, b: Named) => Named = earlier;

console.log(nameOf(new Named('n')), pick(new Named('b'), new Named('a')).name, longer('ab', 'abc'));
console.log(len('xyz'), len([1, 2]), len({ length: 4 }));
console.log(chosen(new Named('y'), new Named('x')).name);
