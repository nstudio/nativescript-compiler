// Whole-number literals as the elements of an array literal given where a generic function takes an array of its type
// parameter, or made by one from them: JavaScript numbers, compared with and read back as the same values held erased.
type Box<V> = { value: V };

function first<V>(xs: V[], d: V): string {
  return `${String(xs[0] ?? d)}/${xs[0] === d}/${xs.length}`;
}

function holds<V>(b: Box<V>, xs: V[]): boolean {
  return xs.includes(b.value);
}

function index<V>(xs: V[], b: Box<V>): number {
  return xs.indexOf(b.value);
}

function last<V>(xs: readonly V[]): V | undefined {
  return xs[xs.length - 1];
}

function pushed<V>(xs: V[], v: V): string {
  xs.push(v);
  return xs.join(',');
}

function listOf<V>(a: V, b: V): V[] {
  return [a, b];
}

const n = 2;

console.log(first([1, 2], 1), first([-1, 0], -1), first([(4), 1 + 1], 4), first([n, 3], n));
console.log(holds({ value: 2 }, [1, 2]), holds({ value: 3 }, [1, 2]), holds({ value: n }, [n]), holds({ value: 2.5 }, [2.5]));
console.log(index([1, 2, 3], { value: 3 }), index([0], { value: 0 }), index<number>([7, 8], { value: 8 }));
console.log(last([1, 2]), String(last([] as number[])), (last([5, 6]) ?? 0) / 4);
console.log(pushed([1, 2], 3), pushed([0.5], 1), pushed<number>([], 7));
console.log(holds({ value: 2 }, listOf(1, 2)), index(listOf(3, -4), { value: -4 }), first(listOf((5), 6), 5), listOf(7, 8)[1] / 2);
