// Outsider torture suite (Round 2): near-identical TypeScript phrasings that must behave identically.
// Probes the exact bug class where one phrasing works and a near-identical phrasing silently diverges.

// 1. Regex match coerced to array via 4 phrasings
function lexCoalesce(s: string): string[] {
	return s.match(/\d+/g) ?? [];
}
function lexOr(s: string): string[] {
	return s.match(/\d+/g) || [];
}
function lexVar(s: string): string[] {
	const m = s.match(/\d+/g);
	return m ? [...m] : [];
}
function lexTernary(s: string): string[] {
	const m = s.match(/\d+/g);
	return m !== null ? m : [];
}
console.log('lex-1:', JSON.stringify([lexCoalesce('1 22 3'), lexOr('1 22 3'), lexVar('1 22 3'), lexTernary('1 22 3')]));
console.log('lex-2:', JSON.stringify([lexCoalesce('none'), lexOr('none'), lexVar('none'), lexTernary('none')]));

// 2. Typed object spread vs Object.assign vs impure spread source with null/undefined fields
interface State {
	n: number;
	err: string | null;
	tag?: string;
}
let calls = 0;
function makeState(): State {
	calls++;
	return { n: 1, err: null };
}
const s0: State = { n: 1, err: null };
const sSpread: State = { ...s0, n: 2 };
const sImpure: State = { ...makeState(), n: 2 };
const sAssign: State = Object.assign({}, s0, { n: 2 });
console.log('spread-1:', JSON.stringify(sSpread), JSON.stringify(sImpure), JSON.stringify(sAssign), 'calls:', calls);
console.log('spread-keys:', Object.keys(sSpread).join(','), Object.keys(sAssign).join(','), 'err' in sSpread, 'tag' in sSpread);

const sWithUndef: State = { n: 1, err: null, tag: undefined };
const sOverwriteNull: State = { ...s0, err: 'boom' };
const sResetNull: State = { ...sOverwriteNull, err: null };
console.log('spread-2:', JSON.stringify(sWithUndef), JSON.stringify(sOverwriteNull), JSON.stringify(sResetNull));

// 3. Callback passing: direct ref vs eta-expanded arrow vs block arrow vs bound method
function doubleNum(x: number): number {
	return x * 2;
}
class Multiplier {
	factor: number;
	constructor(factor: number) {
		this.factor = factor;
	}
	apply(x: number): number {
		return x * this.factor;
	}
}
const mult = new Multiplier(3);
const nums = [1, 2, 3];
console.log(
	'cb:',
	JSON.stringify(nums.map(doubleNum)),
	JSON.stringify(nums.map((x) => doubleNum(x))),
	JSON.stringify(
		nums.map((x) => {
			return doubleNum(x);
		}),
	),
	JSON.stringify(nums.map((x) => mult.apply(x))),
	JSON.stringify(nums.map(mult.apply.bind(mult))),
);

// 4. Nullish coalescing vs explicit ternary vs logical OR on falsy values
function pickCoalesce(v: string | null | undefined): string {
	return v ?? 'fallback';
}
function pickTernary(v: string | null | undefined): string {
	return v !== null && v !== undefined ? v : 'fallback';
}
function pickNotNullish(v: string | null | undefined): string {
	return v != null ? v : 'fallback';
}
for (const sample of ['', '0', 'ok', null, undefined]) {
	console.log('pick:', JSON.stringify([pickCoalesce(sample), pickTernary(sample), pickNotNullish(sample)]));
}

// 5. Object.fromEntries vs reduce vs Map -> fromEntries with null values
const pairs: [string, number | null][] = [
	['a', 1],
	['b', null],
	['c', 0],
];
const fromArr: Record<string, number | null> = Object.fromEntries(pairs);
const fromMap: Record<string, number | null> = Object.fromEntries(new Map<string, number | null>(pairs));
const fromReduce: Record<string, number | null> = pairs.reduce<Record<string, number | null>>((acc, [k, v]) => {
	acc[k] = v;
	return acc;
}, {});
console.log('entries:', JSON.stringify(fromArr), JSON.stringify(fromMap), JSON.stringify(fromReduce));

// 6. Optional chaining vs guarded && chain
interface Deep {
	child?: { name: string | null; items?: string[] };
}
function readOpt(d: Deep | undefined): string {
	return d?.child?.name ?? d?.child?.items?.[0] ?? 'none';
}
function readGuard(d: Deep | undefined): string {
	if (d && d.child && d.child.name != null) return d.child.name;
	if (d && d.child && d.child.items && d.child.items.length > 0) return d.child.items[0];
	return 'none';
}
const deeps: (Deep | undefined)[] = [undefined, {}, { child: { name: null } }, { child: { name: null, items: ['first'] } }, { child: { name: 'hit', items: ['first'] } }];
console.log('deep:', JSON.stringify(deeps.map(readOpt)), JSON.stringify(deeps.map(readGuard)));

// 7. JSON.parse typed assertion with missing & null fields
interface Config {
	host: string;
	port: number;
	tls: boolean | null;
	label?: string;
}
const cfg = JSON.parse('{"host":"localhost","port":8080,"tls":null}') as Config;
console.log('cfg:', cfg.host, cfg.port, cfg.tls, cfg.label, JSON.stringify({ ...cfg, port: 9090 }));
