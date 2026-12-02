// Destructured nullish bindings (`let { authority, path } = change` with `string | null | undefined`, VS Code `URI.with`)
// and immediately-constructed capturing `new class extends Base { ... }(...)` (VS Code `InstantiationService.createChild`).

class FakeUri {
	constructor(
		public readonly scheme: string,
		public readonly authority: string,
		public readonly path: string,
	) {}

	with(change: { scheme?: string; authority?: string | null; path?: string | null }): FakeUri {
		let { scheme, authority, path } = change;
		if (scheme === undefined) {
			scheme = this.scheme;
		}
		if (authority === undefined) {
			authority = this.authority;
		} else if (authority === null) {
			authority = '';
		}
		if (path === undefined) {
			path = this.path;
		} else if (path === null) {
			path = '';
		}
		return new FakeUri(scheme, authority, path);
	}

	format(): string {
		return `${this.scheme}://${this.authority}${this.path}`;
	}
}

const u = new FakeUri('file', 'host', '/a/b.ts');
console.log('u1', u.with({ path: '/c.ts' }).format());
console.log('u2', u.with({ authority: null }).format());
console.log('u3', u.with({ scheme: 'https', authority: 'ex', path: null }).format());

class Container {
	public readonly _children = new Set<Container>();
	public disposed = false;
	constructor(public readonly tag: string) {}

	dispose(): void {
		this.disposed = true;
	}

	createChild(childTag: string): Container {
		const that = this;
		const result = new class extends Container {
			override dispose(): void {
				that._children.delete(result);
				super.dispose();
			}
		}(childTag);
		this._children.add(result);
		return result;
	}
}

const root = new Container('root');
const c1 = root.createChild('child-1');
const c2 = root.createChild('child-2');
console.log('children-before', root._children.size, c1.tag, c1.disposed);
c1.dispose();
console.log('children-after', root._children.size, c1.disposed, c2.disposed);
