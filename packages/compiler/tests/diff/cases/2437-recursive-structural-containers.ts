// Composed structural container conversions: nested records, maps, arrays, tuples, and nullish values
// from untyped JSON or broader container types convert recursively on both Swift and Kotlin.
interface Item {
  id: string;
  score: number;
}

interface WideItem {
  id: string;
  score: number;
  tag?: string;
}

function sumRecord(rec: Record<string, Item>): string {
  return Object.keys(rec)
    .sort()
    .map((k) => `${k}:${rec[k].id}=${rec[k].score}`)
    .join(',');
}

function sumNestedRecord(rec: Record<string, Record<string, Item>>): string {
  return Object.keys(rec)
    .sort()
    .map((g) => `${g}[${sumRecord(rec[g])}]`)
    .join(';');
}

function sumRecordOfArrays(rec: Record<string, Item[]>): string {
  return Object.keys(rec)
    .sort()
    .map((g) => `${g}:${rec[g].map((i) => i.id).join('+')}`)
    .join(';');
}

function sumMap(m: Map<string, Item>): string {
  const parts: string[] = [];
  m.forEach((v, k) => parts.push(`${k}:${v.id}=${v.score}`));
  return parts.join(',');
}

function readTuple(pair: [Item, string]): string {
  return `${pair[0].id}:${pair[0].score}:${pair[1]}`;
}

function readArrayOfRecords(list: Record<string, any>[]): string {
  return list.map((r) => `${r['id']}=${r['score']}`).join(',');
}

const rawRec: Record<string, any> = JSON.parse('{"a":{"id":"x","score":10},"b":{"id":"y","score":20}}');
console.log(sumRecord(rawRec));

const rawNested: Record<string, Record<string, any>> = JSON.parse('{"g1":{"k":{"id":"z","score":7}}}');
console.log(sumNestedRecord(rawNested));

const rawRecArr: Record<string, any[]> = JSON.parse('{"g1":[{"id":"p","score":1},{"id":"q","score":2}]}');
console.log(sumRecordOfArrays(rawRecArr));

const parsedNullish: Record<string, Item | null> = JSON.parse('{"ok":{"id":"n","score":5},"empty":null}');
console.log(parsedNullish['ok']?.id ?? 'none', parsedNullish['empty'] === null);

const parsedTuples: Record<string, [string, number]> = JSON.parse('{"t":["hi",42]}');
console.log(parsedTuples['t'][0], parsedTuples['t'][1]);

const rawMap = new Map<string, any>([['m1', JSON.parse('{"id":"m","score":9}')]]);
console.log(sumMap(rawMap));

const rawPair: [any, any] = [JSON.parse('{"id":"tp","score":3}'), 'ok'];
console.log(readTuple(rawPair));

const wideItems: WideItem[] = [{ id: 'w1', score: 4, tag: 't' }];
console.log(readArrayOfRecords(wideItems));
