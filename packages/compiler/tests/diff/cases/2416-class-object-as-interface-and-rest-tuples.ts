// @experimental-decorators
// Class objects viewed as interfaces (VS Code DI storeServiceDependency/getServiceDependencies),
// self-referencing function expression under `as` cast, and rest parameter of tuple arrays (`...entries: [K, V][]`).

const TARGET_KEY = '$di$target';
const DEPS_KEY = '$di$deps';

interface TagFn {
	(target: any, key: any, index: number): void;
	readonly idName: string;
}

interface TargetObj extends Function {
	[TARGET_KEY]: Function;
	[DEPS_KEY]: { id: TagFn; index: number }[];
}

function storeDep(id: TagFn, target: any, index: number): void {
	if ((target as TargetObj)[TARGET_KEY] === target) {
		(target as TargetObj)[DEPS_KEY].push({ id, index });
	} else {
		(target as TargetObj)[DEPS_KEY] = [{ id, index }];
		(target as TargetObj)[TARGET_KEY] = target;
	}
}

function makeTag(name: string): TagFn {
	const id = function (target: any, _key: any, index: number) {
		storeDep(id, target, index);
	} as TagFn;
	(id as any).idName = name;
	return id;
}

function getDeps(ctor: any): { id: TagFn; index: number }[] {
	return (ctor as TargetObj)[DEPS_KEY] || [];
}

const ILog = makeTag('log');
const ICfg = makeTag('cfg');

class ServiceConsumer {
	constructor(
		public readonly title: string,
		@ILog public readonly log: any,
		@ICfg public readonly cfg: any,
	) {}
}

class TupleBag {
	private map = new Map<any, any>();
	constructor(...entries: [any, any][]) {
		for (const [k, v] of entries) {
			this.map.set(k, v);
		}
	}
	get(k: any): any {
		return this.map.get(k);
	}
	size(): number {
		return this.map.size;
	}
}

const deps = getDeps(ServiceConsumer);
console.log('deps', deps.length, deps.map((d) => `${d.index}:${d.id.idName}`).sort().join(','));

const bag = new TupleBag([ILog, 'LOG_V'], [ICfg, 'CFG_V']);
console.log('bag', bag.size(), bag.get(ILog), bag.get(ICfg));
