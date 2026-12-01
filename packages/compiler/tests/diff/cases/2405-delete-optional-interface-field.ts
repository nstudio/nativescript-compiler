interface EditorOptions {
	lineNumbers?: boolean;
	overflowNode?: string;
	tabSize: number;
}

interface WidgetConfig {
	label?: string;
	count: number;
}

class CustomConfig implements WidgetConfig {
	label?: string;
	count: number;
	constructor(count: number, label?: string) {
		this.count = count;
		this.label = label;
	}
}

class Holder {
	extra?: number;
	constructor(extra?: number) {
		this.extra = extra;
	}
}

function clearLabel(cfg: WidgetConfig): boolean {
	return delete cfg.label;
}

const opts: EditorOptions = { lineNumbers: true, overflowNode: 'body', tabSize: 4 };
console.log('before', opts.overflowNode, 'overflowNode' in opts, Object.keys(opts).join(','), JSON.stringify(opts));
const deleted = delete opts.overflowNode;
console.log('after', deleted, opts.overflowNode, 'overflowNode' in opts, Object.keys(opts).join(','), JSON.stringify(opts));
opts.overflowNode = 'root';
console.log('readded', opts.overflowNode, 'overflowNode' in opts, Object.keys(opts).join(','));

const bag: WidgetConfig = { label: 'hello', count: 2 };
console.log('bag-del', clearLabel(bag), bag.label, 'label' in bag, Object.keys(bag).join(','));

const cls = new CustomConfig(3, 'world');
console.log('cls-del', clearLabel(cls), cls.label);

const h = new Holder(42);
console.log('holder-before', h.extra);
const hd = delete h.extra;
console.log('holder-after', hd, h.extra);
