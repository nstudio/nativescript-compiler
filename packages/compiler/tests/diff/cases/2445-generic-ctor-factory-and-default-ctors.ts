// Generic constructor factories with default constructor params, dynamic property writes,
// and Record<string, unknown> object literals (#76, #77, #78, #82, #83).

class Node {
	children: any[] = [];
	className = '';
	height = 0;
	addChild(c: any) {
		this.children.push(c);
	}
}

class TextNode extends Node {
	constructor(
		public kind: number = 7,
		public text: string = 'default',
	) {
		super();
	}
}

class SubTextNode extends TextNode {}

function h<T extends object>(
	Ctor: new () => T,
	props?: Record<string, unknown> | null,
	children?: readonly (object | null | undefined | false)[],
): T {
	const view = new Ctor();
	if (props) {
		for (const k in props) {
			(view as any)[k] = props[k];
		}
	}
	if (children) {
		for (const c of children) {
			if (c) (view as any).addChild(c);
		}
	}
	return view;
}

class Factory {
	create<T extends object>(Ctor: new () => T): T {
		return new Ctor();
	}
}

function box(className: string, children?: any[]): Node {
	return h(Node, { className }, children);
}

function makeBars(bars: number[]): Node {
	return box(
		'bars',
		bars.map((height) => h(Node, { className: 'bar', height })),
	);
}

const root = makeBars([10, 20, 30]);
console.log(root.className, root.children.length);
console.log((root.children[0] as Node).className, (root.children[1] as Node).height, (root.children[2] as Node).height);

// Repeated construction exercises cached constructor resolution (#76) and default-arg constructors (#83).
const t1 = h(TextNode, { className: 'a' });
const t2 = h(TextNode, { className: 'b' });
const sub = h(SubTextNode, { className: 'sub' });
console.log(t1.kind, t1.text, t1.className);
console.log(t2.kind, t2.text, t2.className);
console.log(sub.kind, sub.text, sub.className);

// Generic method call with unconstrained type parameter (#82) and 1-arg / 2-arg dynamic construction.
const factory = new Factory();
const viaFactory = factory.create(TextNode);
console.log(viaFactory.kind, viaFactory.text);

const CtorAny: any = TextNode;
const c0 = new CtorAny();
const c1 = new CtorAny(42);
const c2 = new CtorAny(99, 'custom');
console.log(c0.kind, c0.text);
console.log(c1.kind, c1.text);
console.log(c2.kind, c2.text);

// Dynamic property writes on a JSDynamic instance with a prototype setter (#77).
class WithProto {
	own = 'initial';
	log: string[] = [];
}
Object.defineProperty(WithProto.prototype, 'tagged', {
	set(this: WithProto, v: string) {
		this.log.push(`proto:${v}`);
	},
});
const wp: any = new WithProto();
wp['own'] = 'updated';
wp['tagged'] = 'hello';
console.log(wp.own, wp.log.join(','));
