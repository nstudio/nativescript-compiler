// Merged interface + namespace, mutable recursive alias interface (`interface Sub extends Base`),
// shorthand property shape conversion, and Error intersection + optional-message Error subclass.
interface ParseOpts {
	allowComments?: boolean;
}
namespace ParseOpts {
	export const DEFAULT: ParseOpts = { allowComments: true };
}

interface TreeNode {
	readonly type: string;
	readonly value?: unknown;
	readonly parent?: TreeNode;
	readonly children?: TreeNode[];
}
interface TreeNodeImpl extends TreeNode {
	type: string;
	value?: unknown;
	parent?: TreeNodeImpl;
	children?: TreeNodeImpl[];
}

function buildTree(opts: ParseOpts = ParseOpts.DEFAULT): TreeNode {
	const root: TreeNodeImpl = { type: 'root', children: [] };
	function attach(n: TreeNode): TreeNode {
		root.children!.push(n as TreeNodeImpl);
		return n;
	}
	const child = attach({ type: 'obj', parent: root, children: [] }) as TreeNodeImpl;
	child.children!.push({ type: 'leaf', value: opts.allowComments ? 42 : 0, parent: child });
	const res = root.children![0];
	delete res.parent;
	return res;
}

class CustomError extends Error {
	constructor(msg?: string) {
		super(msg);
	}
}

function withCode(err: Error & { code?: string }): string {
	return `${err.message}:${err.code ?? 'none'}`;
}

const tree = buildTree();
console.log(tree.type, tree.parent === undefined, tree.children!.length, tree.children![0].value);
const e1 = new CustomError('boom');
const e2 = new CustomError();
console.log(e1.message, e2.message, withCode(Object.assign(new Error('fail'), { code: 'E1' })));
