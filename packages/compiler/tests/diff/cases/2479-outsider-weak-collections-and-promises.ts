// Outsider torture suite (Round 2): WeakMap/WeakSet, Promise.any/race/allSettled, async generators, try/catch/finally + await.

// 1. WeakMap & WeakSet with object and class keys
class NodeKey {
	id: number;
	constructor(id: number) {
		this.id = id;
	}
}
const wm = new WeakMap<NodeKey, string>();
const ws = new WeakSet<NodeKey>();
const k1 = new NodeKey(1);
const k2 = new NodeKey(2);
wm.set(k1, 'alpha').set(k2, 'beta');
ws.add(k1);
console.log('weak:', wm.get(k1), wm.get(k2), wm.has(k1), ws.has(k1), ws.has(k2));
wm.delete(k1);
ws.delete(k1);
console.log('weak-del:', wm.get(k1), wm.has(k1), ws.has(k1));

// 2. Promise.any / Promise.race / Promise.allSettled
async function testCombinators(): Promise<void> {
	const anyWin = await Promise.any([Promise.reject('e1'), Promise.resolve('win'), Promise.reject('e2')]);
	console.log('any-win:', anyWin);

	try {
		await Promise.any([Promise.reject('a'), Promise.reject('b')]);
	} catch (e) {
		const agg = e as AggregateError;
		console.log('any-all-reject:', agg instanceof AggregateError, agg.errors.join(','));
	}

	const settled = await Promise.allSettled([Promise.resolve(1), Promise.reject('fail'), Promise.resolve(3)]);
	console.log(
		'settled:',
		settled.map((r) => (r.status === 'fulfilled' ? `ok:${r.value}` : `err:${String(r.reason)}`)).join('|'),
	);

	const raced = await Promise.race([Promise.resolve('fast'), Promise.reject('late')]);
	console.log('race:', raced);
}

// 3. Async generator + for await..of with early break
async function* countAsync(limit: number): AsyncGenerator<number, void, unknown> {
	try {
		for (let i = 1; i <= limit; i++) {
			yield await Promise.resolve(i * 10);
		}
	} finally {
		console.log('async-gen-finally');
	}
}

async function testAsyncGen(): Promise<void> {
	const out: number[] = [];
	for await (const v of countAsync(5)) {
		out.push(v);
		if (v === 30) break;
	}
	console.log('async-gen:', out.join(','));
}

// 4. try / catch / finally with await and return override
async function asyncTryFinally(shouldThrow: boolean): Promise<string> {
	const log: string[] = [];
	try {
		log.push('try');
		if (shouldThrow) {
			await Promise.reject(new Error('boom'));
		}
		return `ok:${log.join('-')}`;
	} catch (e) {
		log.push(`catch:${(e as Error).message}`);
		return `caught:${log.join('-')}`;
	} finally {
		await Promise.resolve();
		log.push('finally');
		console.log('tf-log:', log.join('>'));
	}
}

async function main(): Promise<void> {
	await testCombinators();
	await testAsyncGen();
	console.log('tf-1:', await asyncTryFinally(false));
	console.log('tf-2:', await asyncTryFinally(true));
}

main();
