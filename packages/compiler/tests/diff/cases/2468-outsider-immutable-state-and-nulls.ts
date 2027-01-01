// Outsider TypeScript torture test 2: immutable nested state updates, null vs undefined preservation, JSON round-trip, ?? vs ||.
interface User {
	id: string;
	bio: string | null;
	nick?: string;
}
interface AppState {
	count: number;
	error: string | null;
	user: User | null;
	tags: string[];
}

function reduce(state: AppState, action: { type: 'inc' } | { type: 'fail'; msg: string } | { type: 'clearErr' } | { type: 'clearBio' }): AppState {
	switch (action.type) {
		case 'inc':
			return { ...state, count: state.count + 1 };
		case 'fail':
			return { ...state, error: action.msg };
		case 'clearErr':
			return { ...state, error: null };
		case 'clearBio':
			return { ...state, user: state.user ? { ...state.user, bio: null } : null };
	}
}

let st: AppState = { count: 0, error: null, user: { id: 'u1', bio: 'hi', nick: 'n' }, tags: ['a'] };
st = reduce(st, { type: 'inc' });
console.log('st1', JSON.stringify(st));
st = reduce(st, { type: 'fail', msg: 'oops' });
console.log('st2', JSON.stringify(st));
st = reduce(st, { type: 'clearErr' });
st = reduce(st, { type: 'clearBio' });
console.log('st3', JSON.stringify(st));

const entries: [string, number | null][] = [
	['a', 1],
	['b', null],
	['c', 0],
];
const fromEnt = Object.fromEntries(entries);
console.log('fromEntries', JSON.stringify(fromEnt), fromEnt['b']);

const recNull: Record<string, number | null> = { a: 1, b: null };
recNull['c'] = null;
console.log('recNull', JSON.stringify(recNull), recNull['b'], recNull['c']);

const parsed = JSON.parse('{"x":0,"y":"","z":false,"n":null,"arr":[1,null,true]}') as Record<string, unknown>;
console.log('jsonRoundTrip', JSON.stringify(parsed));

function coalesce(a: number | null | undefined, b: string | null | undefined, c: boolean | null | undefined): string {
	return `${a ?? 99}|${a || 99}|${b ?? 'fb'}|${b || 'fb'}|${c ?? true}|${c || true}`;
}
console.log('coalesce0', coalesce(0, '', false));
console.log('coalesceNull', coalesce(null, null, null));
console.log('coalesceUndef', coalesce(undefined, undefined, undefined));
