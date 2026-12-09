// Chained nullish coalescing where an inner `??` has type `undefined` (`undefined ?? undefined ?? 42`,
// `null ?? undefined ?? 42`) must keep nullishness rather than collapsing `undefined` to Swift `()` or Kotlin `Unit`.
const u: undefined = undefined;
const n: null = null;
let x: any;
x = n ?? u ?? 42;
console.log(x);
x = u ?? n ?? 42;
console.log(x);
x = n ?? n ?? 42;
console.log(x);
x = u ?? u ?? 42;
console.log(x);
const typed: number = (u ?? u) ?? 99;
console.log(typed);
