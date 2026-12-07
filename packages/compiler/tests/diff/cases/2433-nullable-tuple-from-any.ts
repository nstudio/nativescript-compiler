// @app-lenient
// Converting a dynamic array (`Any?`, as from RxJS `withLatestFrom` / `combineLatest`) into a nullable tuple parameter `[A, B]` or `[A, B, C]`.
interface Action {
	kind: string;
}

interface Item {
	id: string;
}

function dispatch(cb: (payload: any) => string, raw: any): string {
	return cb(raw);
}

const r2 = dispatch(([action, items]: [Action, Item[]]) => `${action.kind}:${items.length}:${items[0].id}`, [
	{ kind: 'UPDATE' },
	[{ id: 'r1' }, { id: 'r2' }],
]);
console.log(r2);

const r3 = dispatch(([a, b, c]: [string, number, boolean]) => `${a}/${b}/${c}`, ['hi', 7, true]);
console.log(r3);
