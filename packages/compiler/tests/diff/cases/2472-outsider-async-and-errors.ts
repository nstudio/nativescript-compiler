// Outsider TypeScript torture test 6: async/await, custom Error subclasses, finally ordering, Promise.all/allSettled/race, worker pool.
class AppError extends Error {
	readonly code: number;
	constructor(code: number, message: string) {
		super(message);
		this.name = 'AppError';
		this.code = code;
	}
}

async function delayVal<T>(val: T, ticks: number): Promise<T> {
	for (let i = 0; i < ticks; i++) await Promise.resolve();
	return val;
}

async function withFinally(shouldThrow: boolean): Promise<string> {
	const log: string[] = [];
	try {
		log.push('try');
		if (shouldThrow) throw new AppError(404, 'not found');
		return await delayVal('ok', 1);
	} catch (e) {
		if (e instanceof AppError) log.push(`app:${e.code}:${e.message}:${e instanceof Error}`);
		else log.push('other');
		return log.join('|');
	} finally {
		log.push('finally');
		if (!shouldThrow) console.log('finallyOk', log.join('|'));
	}
}

async function runPool(items: number[], concurrency: number): Promise<number[]> {
	const results: number[] = new Array(items.length).fill(0);
	let next = 0;
	async function worker(): Promise<void> {
		while (next < items.length) {
			const idx = next++;
			results[idx] = await delayVal(items[idx] * 10, (items.length - idx) % 3);
		}
	}
	const workers: Promise<void>[] = [];
	for (let w = 0; w < concurrency; w++) workers.push(worker());
	await Promise.all(workers);
	return results;
}

async function main(): Promise<void> {
	console.log('wfOk', await withFinally(false));
	console.log('wfErr', await withFinally(true));

	const all = await Promise.all([delayVal('first', 3), delayVal('second', 1), delayVal('third', 2)]);
	console.log('all', JSON.stringify(all));

	const settled = await Promise.allSettled([
		delayVal(1, 1),
		Promise.reject(new AppError(500, 'fail')),
		delayVal(3, 2),
	]);
	console.log(
		'settled',
		settled.map((s) => (s.status === 'fulfilled' ? `ok:${s.value}` : `err:${(s.reason as AppError).code}`)).join(','),
	);

	const raced = await Promise.race([delayVal('slow', 4), delayVal('fast', 1)]);
	console.log('race', raced);

	const pooled = await runPool([1, 2, 3, 4, 5, 6], 2);
	console.log('pool', JSON.stringify(pooled));
}

main();
