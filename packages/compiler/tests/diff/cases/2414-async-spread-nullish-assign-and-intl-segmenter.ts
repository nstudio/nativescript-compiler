// Async spread before await, parenthesized assignment to JSNullish slot, iterator [Symbol.dispose], Intl.Segmenter & Intl.Locale.
async function collectWithSpread(prefix: string[], tail: Promise<string>): Promise<string[]> {
  return [...prefix, await tail];
}

function drainNullish(items: (string | null)[]): string {
  let i = 0;
  const read = (): string | null => (i < items.length ? items[i++] : null);
  let chunk: string | null | undefined = undefined;
  const out: string[] = [];
  while ((chunk = read()) !== null) {
    out.push(chunk);
  }
  return out.join('|');
}

function makeDisposableIter(vals: number[]): IterableIterator<number> {
  let idx = 0;
  return {
    [Symbol.iterator]() {
      return this;
    },
    [Symbol.dispose]() {
      /* no-op */
    },
    next(): IteratorResult<number> {
      if (idx < vals.length) return { done: false, value: vals[idx++] };
      return { done: true, value: undefined };
    },
  } as IterableIterator<number>;
}

const segG = new Intl.Segmenter('en-US', { granularity: 'grapheme' });
const graphemes: string[] = [];
for (const s of segG.segment('hi!')) graphemes.push(`${s.index}:${s.segment}`);
const segW = new Intl.Segmenter('en-US', { granularity: 'word' });
const words: string[] = [];
for (const s of segW.segment('hello world')) {
  if (s.isWordLike) words.push(s.segment);
}
const c = segG.segment('abc').containing(1);

const loc = new Intl.Locale('en-US');
console.log(drainNullish(['x', 'y', null, 'z']));
const iterOut: number[] = [];
for (const n of makeDisposableIter([10, 20, 30])) iterOut.push(n);
console.log(iterOut.join(','));
console.log(graphemes.join(','), '|', words.join(','), '|', c?.segment, c?.index);
console.log(loc.baseName, loc.language, loc.region, loc.toString());

collectWithSpread(['a', 'b'], Promise.resolve('c')).then((arr) => {
  console.log(arr.join('+'));
});
