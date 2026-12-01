// A generic function's parameter that may be null or undefined (`x: T | null | undefined`, held as any value) given null:
// `??` falls back for it, whatever the type parameter is bound to (a string, a number, an interface, a class, or any value
// where the call's result goes).
interface Pt {
  x: number;
}
class Box {
  constructor(readonly n: number) {}
}

function present<T>(x: T | null | undefined, d: T): T {
  return x ?? d;
}
function chained<T>(x: T | null | undefined, y: T | null | undefined, d: T): T {
  return x ?? y ?? d;
}
function loose<T>(x: T | null | undefined, d: T): T {
  return x != null ? x : d;
}
function assigned<T>(x: T | null | undefined, d: T): T {
  let v = x;
  v ??= d;
  return v;
}
function orElse<T>(x: T | null | undefined, d: T): T {
  return x || d;
}

console.log(present<string>(null, 'd'), present<number>(undefined, 2), present('a', 'b'), present(0, 1));
const s: string = present<string>(null, 'd');
const p = present<Pt>(null, { x: 1 });
console.log(s.length, p.x, present<Pt>({ x: 3 }, { x: 1 }).x, present<Box>(null, new Box(2)).n);
console.log(chained<string>(null, null, 'd'), chained<string>(null, 'b', 'd'), chained<string>(undefined, 'b', 'd'));
console.log(loose<string>(null, 'd'), assigned<string>(null, 'd'), orElse<string>(null, 'd'));
