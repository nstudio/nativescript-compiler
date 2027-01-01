// Outsider torture suite (Round 2): deep class inheritance, super calls, accessors, abstract classes, private fields.

abstract class Shape {
	static created = 0;
	readonly id: number;
	#label: string;

	constructor(label: string) {
		Shape.created++;
		this.id = Shape.created;
		this.#label = label;
	}

	get label(): string {
		return this.#label;
	}

	set label(v: string) {
		this.#label = v.trim();
	}

	abstract area(): number;

	describe(): string {
		return `${this.label}#${this.id}=${this.area()}`;
	}
}

class Rect extends Shape {
	width: number;
	height: number;

	constructor(width: number, height: number, label = 'rect') {
		super(label);
		this.width = width;
		this.height = height;
	}

	override area(): number {
		return this.width * this.height;
	}

	override describe(): string {
		return `Rect(${super.describe()})`;
	}
}

class Square extends Rect {
	constructor(side: number) {
		super(side, side, 'square');
	}

	get side(): number {
		return this.width;
	}

	set side(v: number) {
		this.width = v;
		this.height = v;
	}

	override describe(): string {
		return `Square[${super.describe()}]`;
	}
}

interface Printable {
	print(): string;
}

class TaggedSquare extends Square implements Printable {
	tag: string;
	constructor(side: number, tag: string) {
		super(side);
		this.tag = tag;
	}
	print(): string {
		return `${this.tag}:${this.describe()}`;
	}
}

const r = new Rect(3, 4);
const sq = new Square(5);
const tsq = new TaggedSquare(2, 'tile');
sq.label = '  big-sq  ';
sq.side = 6;

const shapes: Shape[] = [r, sq, tsq];
console.log('areas:', shapes.map((s) => s.area()).join(','));
console.log('desc:', shapes.map((s) => s.describe()).join(' | '));
console.log('print:', tsq.print());
console.log('created:', Shape.created, Rect.created, Square.created);
console.log(
	'instanceof:',
	r instanceof Shape,
	r instanceof Rect,
	r instanceof Square,
	sq instanceof Rect,
	tsq instanceof Square,
	tsq instanceof Shape,
);

// Super getter/setter chain
class BaseBox {
	protected _value = 10;
	get value(): number {
		return this._value;
	}
	set value(v: number) {
		this._value = v;
	}
}

class ClampedBox extends BaseBox {
	override get value(): number {
		return super.value;
	}
	override set value(v: number) {
		super.value = Math.max(0, Math.min(100, v));
	}
}

const box = new ClampedBox();
box.value = 150;
const hi = box.value;
box.value = -5;
const lo = box.value;
box.value = 42;
console.log('box:', hi, lo, box.value);
