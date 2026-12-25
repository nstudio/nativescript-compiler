// Regression guard for AnimationBase.fixupAnimationPromise: capturing original `promise.then`
// and wrapping `promise.then` to delegate back to `_then.apply(promise, arguments)` must not
// infinitely recurse through `jsSideProperties["then"]`.
function fixup(promise: any, tag: string): any {
	let cancelled = false;
	promise.cancel = () => {
		cancelled = true;
	};
	const _then = promise.then;
	promise.then = function () {
		const r = _then.apply(promise, arguments);
		fixup(r, tag + '+');
		return r;
	};
	const _catch = promise.catch;
	promise.catch = function () {
		const r = _catch.apply(promise, arguments);
		fixup(r, tag + '!');
		return r;
	};
	promise.tag = tag;
	promise.wasCancelled = () => cancelled;
	return promise;
}

const p: any = Promise.resolve(21);
fixup(p, 'root');
const chained: any = p.then((v: number) => v * 2);
chained.cancel();
chained.then((v: number) => {
	console.log('value=' + v, 'tag=' + chained.tag, 'cancelled=' + chained.wasCancelled());
});
