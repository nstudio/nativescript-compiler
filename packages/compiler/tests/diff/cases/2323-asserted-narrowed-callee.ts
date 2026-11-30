// A function parameter defaulted in the body, then called through a non-null assertion its type no longer needs.
function distinct(values: number[], comparator?: (previous: number, current: number) => boolean): number[] {
  comparator = comparator ?? ((a, b) => a === b);
  const out: number[] = [];
  let first = true;
  let previous = 0;
  for (const v of values) {
    if (first || !comparator!(previous, v)) {
      first = false;
      previous = v;
      out.push(v);
    }
  }
  return out;
}
console.log(distinct([1, 1, 2, 2, 3, 1]).join());
console.log(distinct([1, 2, 4, 5, 9], (a, b) => b - a < 2).join());
