// @app-lenient
// An instance class field initialized to a `function () { ... this ... }` expression receives the class instance when called as `this.field()`.
class Box {
	value = 'ready';
	readSelf = function () {
		const ref = new WeakRef(this);
		return ref.deref()?.value ?? 'missing';
	};
	run(): string {
		return this.readSelf();
	}
}

const b = new Box();
console.log(b.run());
