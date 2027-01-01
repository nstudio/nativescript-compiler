// Outsider TypeScript torture test 5: abstract classes, private fields, getters/setters, closures over let, nested destructuring.
abstract class Shape {
	abstract area(): number;
	describe(): string {
		return `${this.kind()}=${Math.round(this.area() * 100) / 100}`;
	}
	protected abstract kind(): string;
}

class Rect extends Shape {
	#w: number;
	#h: number;
	constructor(w: number, h: number) {
		super();
		this.#w = w;
		this.#h = h;
	}
	get width(): number {
		return this.#w;
	}
	set width(v: number) {
		if (v < 0) throw new RangeError('neg');
		this.#w = v;
	}
	area(): number {
		return this.#w * this.#h;
	}
	protected kind(): string {
		return 'rect';
	}
	static square(side: number): Rect {
		return new Rect(side, side);
	}
}

class Circle extends Shape {
	readonly r: number;
	constructor(r: number) {
		super();
		this.r = r;
	}
	area(): number {
		return Math.PI * this.r * this.r;
	}
	protected kind(): string {
		return 'circle';
	}
}

const r = Rect.square(4);
r.width = 5;
const shapes: Shape[] = [r, new Circle(2)];
console.log('shapes', shapes.map((s) => s.describe()).join('|'));

const fns: (() => number)[] = [];
for (let i = 0; i < 4; i++) {
	fns.push(() => i * i);
}
console.log('closures', fns.map((f) => f()).join(','));

interface Config {
	host?: string;
	port?: number;
	tls?: boolean;
}
function formatCfg({ host = 'localhost', port = 8080, tls = false }: Config = {}): string {
	return `${tls ? 'https' : 'http'}://${host}:${port}`;
}
console.log('cfg', formatCfg(), formatCfg({ host: 'api.local', tls: true }));

const payload = { a: [10, 20, 30] as number[], c: 1, d: 2 };
const {
	a: [first = 0, ...tail],
	c,
	...restObj
} = payload;
console.log('destr', first, JSON.stringify(tail), c, JSON.stringify(restObj));

let x = 1;
let y = 2;
[x, y] = [y, x];
console.log('swap', x, y);
