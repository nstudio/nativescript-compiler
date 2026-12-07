// @assign-fields
// Assign-fields mode: a field initializer passing an arrow that reads a parameter property into a synchronous call (`createEffect(() => this.dep.run())`) must run after parameter properties are assigned.
class Dep {
	label: string;
	constructor(label: string) {
		this.label = label;
	}
	read(): string {
		return this.label;
	}
}

function buildSync<T>(factory: () => T): T {
	return factory();
}

class Holder {
	built = buildSync(() => this.dep.read() + ':' + this.tag);
	lazy = () => this.dep.read();
	constructor(
		private dep: Dep,
		private tag: string,
	) {}
}

const h = new Holder(new Dep('ok'), '42');
console.log(h.built);
console.log(h.lazy());
