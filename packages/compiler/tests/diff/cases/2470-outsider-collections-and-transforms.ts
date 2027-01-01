// Outsider TypeScript torture test 4: arrays, Sets, Maps, Record grouping, immutable ES2023 array ops, multi-key sorting.
const squares = Array.from({ length: 5 }, (_, i) => i * i);
console.log('squares', JSON.stringify(squares));

const dedup = [...new Set([3, 1, 2, 1, 3, 4, 2])];
console.log('dedup', JSON.stringify(dedup));

const m = new Map<string, number>([
	['a', 1],
	['b', 2],
	['c', 3],
]);
m.delete('b');
m.set('b', 20);
console.log('mapOrder', JSON.stringify([...m.entries()]));

const byLen: Record<string, string[]> = {};
for (const w of ['hi', 'cat', 'to', 'dog', 'a']) {
	const k = String(w.length);
	(byLen[k] ??= []).push(w);
}
console.log('byLen', JSON.stringify(byLen));

const orig = [4, 2, 5, 1, 3];
const sorted = orig.toSorted((a, b) => a - b);
const reversed = orig.toReversed();
const spliced = orig.toSpliced(1, 2, 99, 100);
console.log('orig', JSON.stringify(orig));
console.log('immut', JSON.stringify(sorted), JSON.stringify(reversed), JSON.stringify(spliced));
console.log('findLast', orig.findLast((x) => x > 2), orig.findLastIndex((x) => x > 2), orig.at(-1), orig.at(-10));

const flat = [1, 2, 3].flatMap((x) => [x, x * 10]);
console.log('flatMap', JSON.stringify(flat));

interface Row {
	dept: string;
	score: number;
	name: string;
}
const rows: Row[] = [
	{ dept: 'eng', score: 90, name: 'Ada' },
	{ dept: 'art', score: 95, name: 'Zoe' },
	{ dept: 'eng', score: 95, name: 'Bob' },
	{ dept: 'eng', score: 90, name: 'Amy' },
];
const ranked = [...rows].sort((a, b) => a.dept.localeCompare(b.dept) || b.score - a.score || a.name.localeCompare(b.name));
console.log('ranked', ranked.map((r) => `${r.dept}:${r.score}:${r.name}`).join(','));
