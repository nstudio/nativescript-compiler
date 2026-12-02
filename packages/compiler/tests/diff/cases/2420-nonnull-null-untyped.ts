// Non-null / type assertions around `null` (`null!`, `(null)!`, `null as unknown as T`) written into
// untyped (`any` / `unknown` / `Record<string, any>`) slots must preserve JS `null` (not `undefined`),
// matching `=== null` and `=== undefined` checks at runtime.

class DynamicNode {
	parent: any;
	left: any;
	right: unknown;
	label: string;

	constructor(label: string) {
		this.label = label;
		this.parent = this;
		this.left = this;
		this.right = this;
	}

	detach(): void {
		this.parent = null!;
		this.left = (null)!;
		this.right = null as unknown as DynamicNode;
	}
}

const n = new DynamicNode('root');
console.log('before:', n.parent === n, n.parent === null, n.parent === undefined);
n.detach();
console.log('detached:', n.parent === null, n.parent === undefined, n.left === null, n.left === undefined, n.right === null, n.right === undefined);

const bag: Record<string, any> = {};
bag.a = null!;
bag.b = (null)!;
bag.c = null as unknown as string;
console.log('bag:', bag.a === null, bag.a === undefined, bag.b === null, bag.b === undefined, bag.c === null, bag.c === undefined);
