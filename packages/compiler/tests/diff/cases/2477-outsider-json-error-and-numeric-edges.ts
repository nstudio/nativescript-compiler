// Outsider torture suite (Round 2): JSON stringify/parse, Error subclasses & cause, AggregateError, numeric edge cases.

// 1. JSON.stringify with toJSON, replacer function, replacer array, indentation, undefined/null
class Money {
	amount: number;
	currency: string;
	constructor(amount: number, currency: string) {
		this.amount = amount;
		this.currency = currency;
	}
	toJSON(): string {
		return `${this.amount} ${this.currency}`;
	}
}

const payload = {
	price: new Money(25, 'USD'),
	secret: 'hidden',
	count: 3,
	empty: null as string | null,
	missing: undefined as string | undefined,
	list: [1, undefined, null, 4],
};
console.log('json-plain:', JSON.stringify(payload));
console.log(
	'json-replacer-fn:',
	JSON.stringify(payload, (k, v) => (k === 'secret' ? undefined : v)),
);
console.log('json-replacer-arr:', JSON.stringify(payload, ['count', 'empty', 'price']));
console.log('json-pretty:', JSON.stringify({ a: 1, b: [2] }, null, 2));

// Circular reference detection
const cyclic: Record<string, unknown> = { a: 1 };
cyclic.self = cyclic;
try {
	JSON.stringify(cyclic);
	console.log('cyclic: no-throw');
} catch (e) {
	console.log('cyclic:', e instanceof TypeError);
}

// 2. Error subclasses, cause, AggregateError
class DomainError extends Error {
	readonly code: string;
	constructor(code: string, message: string, cause?: unknown) {
		super(message, cause !== undefined ? { cause } : undefined);
		this.name = 'DomainError';
		this.code = code;
	}
}

const root = new Error('disk full');
const wrapped = new DomainError('E_SAVE', 'failed to save', root);
console.log('err:', wrapped.name, wrapped.code, wrapped.message, wrapped.toString());
console.log('err-cause:', wrapped.cause === root, wrapped instanceof Error, wrapped instanceof DomainError);

const agg = new AggregateError([new TypeError('bad type'), new RangeError('out of range')], 'multiple');
console.log('agg:', agg.name, agg.message, agg.errors.length, (agg.errors[0] as Error).message, (agg.errors[1] as Error).name);

// 3. Numeric edge cases: -0, Object.is, NaN, Infinity, bitwise, BigInt
const negZero = -0;
console.log('negZero:', Object.is(negZero, -0), Object.is(negZero, 0), negZero === 0, 1 / negZero === -Infinity, String(negZero));
console.log('nan:', Object.is(NaN, NaN), Number.isNaN(NaN), Number.isNaN('NaN'), Number.isFinite(Infinity), Number.isFinite(42));
console.log('safeInt:', Number.isSafeInteger(9007199254740991), Number.isSafeInteger(9007199254740992), Number.isInteger(4.0), Number.isInteger(4.5));
console.log('bitwise:', ~0, 1 << 31, (-1) >>> 0, (0xff & 0x0f) | 0x30, 5 ^ 3);
const bigA = 9007199254740993n;
const bigB = 10n;
console.log('bigint:', (bigA + bigB).toString(), (bigA * 2n).toString(), bigA > 9007199254740992n);
