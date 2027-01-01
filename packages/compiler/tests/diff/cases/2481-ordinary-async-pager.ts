// Ordinary strict-TS pattern: cursor-based async pager with retries, async generator, and Promise.all.

interface Page<T> {
	items: T[];
	nextCursor: string | null;
}

interface FetchStats {
	calls: number;
	failures: number;
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries: number): Promise<T> {
	let attempt = 0;
	while (true) {
		try {
			return await fn();
		} catch (err) {
			if (attempt >= maxRetries) throw err;
			attempt++;
		}
	}
}

async function fetchAllPages<T>(
	fetchPage: (cursor: string | null) => Promise<Page<T>>,
	maxPages = 10,
): Promise<T[]> {
	const out: T[] = [];
	let cursor: string | null = null;
	let pages = 0;
	while (pages < maxPages) {
		const page = await fetchPage(cursor);
		for (const item of page.items) out.push(item);
		pages++;
		if (page.nextCursor === null) break;
		cursor = page.nextCursor;
	}
	return out;
}

async function* iteratePages<T>(
	fetchPage: (cursor: string | null) => Promise<Page<T>>,
): AsyncGenerator<T, void, void> {
	let cursor: string | null = null;
	while (true) {
		const page = await fetchPage(cursor);
		for (const item of page.items) yield item;
		if (page.nextCursor === null) return;
		cursor = page.nextCursor;
	}
}

interface RecordItem {
	id: number;
	name: string;
}

function makeMockPager(pages: Record<string, Page<RecordItem>>, failOnceKey: string | null, stats: FetchStats) {
	let failedOnce = false;
	return async (cursor: string | null): Promise<Page<RecordItem>> => {
		stats.calls++;
		const key = cursor ?? 'start';
		await Promise.resolve();
		if (failOnceKey !== null && key === failOnceKey && !failedOnce) {
			failedOnce = true;
			stats.failures++;
			throw new Error(`transient:${key}`);
		}
		return pages[key] ?? { items: [], nextCursor: null };
	};
}

async function main() {
	const data: Record<string, Page<RecordItem>> = {
		start: { items: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }], nextCursor: 'p2' },
		p2: { items: [{ id: 3, name: 'c' }], nextCursor: 'p3' },
		p3: { items: [{ id: 4, name: 'd' }, { id: 5, name: 'e' }], nextCursor: null },
	};

	const stats1: FetchStats = { calls: 0, failures: 0 };
	const pager1 = makeMockPager(data, 'p2', stats1);
	const all = await fetchAllPages((c) => withRetry(() => pager1(c), 2));
	console.log('pager-all:', all.map((x) => `${x.id}:${x.name}`).join(','), 'calls:', stats1.calls, 'fails:', stats1.failures);

	const stats2: FetchStats = { calls: 0, failures: 0 };
	const pager2 = makeMockPager(data, null, stats2);
	const streamed: string[] = [];
	for await (const item of iteratePages(pager2)) {
		streamed.push(item.name);
		if (streamed.length === 3) break;
	}
	console.log('pager-stream:', streamed.join(','), 'calls:', stats2.calls);

	const [batchA, batchB] = await Promise.all([
		fetchAllPages(makeMockPager(data, null, { calls: 0, failures: 0 }), 2),
		fetchAllPages(makeMockPager(data, null, { calls: 0, failures: 0 }), 1),
	]);
	console.log('pager-parallel:', batchA.length, batchB.length);
}

main();
