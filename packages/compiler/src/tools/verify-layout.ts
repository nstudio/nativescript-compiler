// Cross-platform native layout-tree parsing and diffing for `ns compile verify`.
// Normalizes iOS XCUITest accessibility snapshots and Android uiautomator XML dumps into one
// tree shape and reports per-element position shifts (dx/dy), size deltas (dw/dh), and missing/extra nodes.

export interface LayoutFrame {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface LayoutNode {
	type: string;
	label?: string;
	identifier?: string;
	value?: string;
	frame: LayoutFrame;
	children: LayoutNode[];
}

export interface LayoutDelta {
	kind: 'shifted' | 'resized' | 'missing' | 'extra';
	type: string;
	label?: string;
	identifier?: string;
	path: string;
	jsFrame?: LayoutFrame;
	compiledFrame?: LayoutFrame;
	dx: number;
	dy: number;
	dw: number;
	dh: number;
}

export interface LayoutDiffSummary {
	jsNodes: number;
	compiledNodes: number;
	matched: number;
	shifted: number;
	resized: number;
	missing: number;
	extra: number;
	maxShift: number;
	maxResize: number;
	deltas: LayoutDelta[];
}

export interface LayoutDiffOptions {
	/** Minimum x/y shift (pt on iOS, px on Android) to report. Default 2. */
	positionTolerance?: number;
	/** Minimum width/height delta to report. Default 2. */
	sizeTolerance?: number;
	/** Ignore elements whose bottom edge sits within this top status-bar band (points/px). Default 0. */
	ignoreTopPx?: number;
	/** Ignore elements whose top edge sits below this bottom home-indicator/nav band (points/px). Default Infinity. */
	ignoreBottomY?: number;
	/** Maximum number of deltas kept in summary (sorted by severity). Default 25. */
	maxDeltas?: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function decodeXmlEntities(s: string): string {
	return s
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
		.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
		.replace(/&amp;/g, '&');
}

function parseBounds(raw: string): LayoutFrame {
	const m = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(raw);
	if (!m) return { x: 0, y: 0, width: 0, height: 0 };
	const x1 = Number(m[1]),
		y1 = Number(m[2]),
		x2 = Number(m[3]),
		y2 = Number(m[4]);
	return { x: x1, y: y1, width: Math.max(0, x2 - x1), height: Math.max(0, y2 - y1) };
}

/** Parses Android `uiautomator dump` XML into a normalized `LayoutNode` tree. */
export function parseAndroidUiAutomatorXml(xml: string): LayoutNode {
	const root: LayoutNode = { type: 'Hierarchy', frame: { x: 0, y: 0, width: 0, height: 0 }, children: [] };
	const stack: LayoutNode[] = [root];
	const tagRe = /<(\/?)node\b([^>]*?)(\/?)>/g;
	let match: RegExpExecArray | null;
	while ((match = tagRe.exec(xml))) {
		const isClose = match[1] === '/';
		const attrStr = match[2];
		const selfClosing = match[3] === '/';
		if (isClose) {
			if (stack.length > 1) stack.pop();
			continue;
		}
		const attrs: Record<string, string> = {};
		const attrRe = /([a-zA-Z0-9_:-]+)="([^"]*)"/g;
		let am: RegExpExecArray | null;
		while ((am = attrRe.exec(attrStr))) {
			attrs[am[1]] = decodeXmlEntities(am[2]);
		}
		const rawClass = attrs['class'] ?? 'View';
		const type = rawClass.includes('.') ? rawClass.slice(rawClass.lastIndexOf('.') + 1) : rawClass;
		const text = (attrs['text'] ?? '').trim();
		const desc = (attrs['content-desc'] ?? '').trim();
		const label = text || desc || undefined;
		const rawId = (attrs['resource-id'] ?? '').trim();
		const identifier = rawId ? (rawId.includes(':id/') ? rawId.slice(rawId.indexOf(':id/') + 4) : rawId) : undefined;
		const frame = parseBounds(attrs['bounds'] ?? '');
		const node: LayoutNode = {
			type,
			...(label ? { label } : {}),
			...(identifier ? { identifier } : {}),
			frame,
			children: [],
		};
		stack[stack.length - 1].children.push(node);
		if (!selfClosing) stack.push(node);
	}
	if (root.children.length === 1) return root.children[0];
	if (root.children.length > 0) {
		let maxX = 0,
			maxY = 0;
		for (const c of root.children) {
			maxX = Math.max(maxX, c.frame.x + c.frame.width);
			maxY = Math.max(maxY, c.frame.y + c.frame.height);
		}
		root.frame = { x: 0, y: 0, width: maxX, height: maxY };
	}
	return root;
}

/** Normalizes a raw JSON snapshot object (e.g. from iOS XCUITest `Driver.swift`) into a `LayoutNode`. */
export function normalizeLayoutNode(raw: unknown): LayoutNode {
	const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const f = (obj.frame && typeof obj.frame === 'object' ? obj.frame : {}) as Record<string, unknown>;
	const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : undefined;
	const identifier = typeof obj.identifier === 'string' && obj.identifier.trim() ? obj.identifier.trim() : undefined;
	const value = typeof obj.value === 'string' && obj.value.trim() ? obj.value.trim() : undefined;
	const children = Array.isArray(obj.children) ? obj.children.map(normalizeLayoutNode) : [];
	return {
		type: typeof obj.type === 'string' && obj.type ? obj.type : 'Unknown',
		...(label ? { label } : {}),
		...(identifier ? { identifier } : {}),
		...(value ? { value } : {}),
		frame: {
			x: round1(Number(f.x ?? 0)),
			y: round1(Number(f.y ?? 0)),
			width: round1(Number(f.width ?? 0)),
			height: round1(Number(f.height ?? 0)),
		},
		children,
	};
}

interface FlatNode {
	node: LayoutNode;
	path: string;
	normLabel: string;
	cx: number;
	cy: number;
	area: number;
}

const IGNORED_TYPES = new Set(['StatusBar', 'Keyboard', 'Application', 'Window', 'Hierarchy']);
const LEAF_OR_VISUAL_TYPES = new Set([
	'StaticText',
	'Button',
	'Image',
	'TextField',
	'SecureTextField',
	'TextView',
	'Switch',
	'Slider',
	'SegmentedControl',
	'SearchField',
	'Link',
	'TabBar',
	'NavigationBar',
	'TextView',
	'EditText',
	'ImageView',
	'ImageButton',
	'CheckBox',
	'RadioButton',
	'CompoundButton',
	'SeekBar',
	'ProgressBar',
]);

function flattenVisible(root: LayoutNode, opts: LayoutDiffOptions): FlatNode[] {
	const out: FlatNode[] = [];
	const ignoreTop = opts.ignoreTopPx ?? 0;
	const ignoreBottomY = opts.ignoreBottomY ?? Infinity;
	const walk = (n: LayoutNode, prefix: string, index: number) => {
		if (n.type === 'StatusBar' || n.type === 'Keyboard') return;
		const seg = n.identifier ? `${n.type}#${n.identifier}` : `${n.type}[${index}]`;
		const path = prefix ? `${prefix}/${seg}` : seg;
		const { x, y, width, height } = n.frame;
		const visible = width > 0.5 && height > 0.5 && y + height > ignoreTop && y < ignoreBottomY;
		const hasIdentity = Boolean(n.label || n.identifier || n.value);
		const isLeaf = n.children.length === 0;
		const keep = visible && !IGNORED_TYPES.has(n.type) && (hasIdentity || isLeaf || LEAF_OR_VISUAL_TYPES.has(n.type));
		if (keep) {
			out.push({
				node: n,
				path,
				normLabel: (n.label ?? '').replace(/\s+/g, ' ').trim(),
				cx: x + width / 2,
				cy: y + height / 2,
				area: width * height,
			});
		}
		for (let i = 0; i < n.children.length; i++) walk(n.children[i], path, i);
	};
	walk(root, '', 0);
	return out;
}

function frameIoU(a: LayoutFrame, b: LayoutFrame): number {
	const x1 = Math.max(a.x, b.x);
	const y1 = Math.max(a.y, b.y);
	const x2 = Math.min(a.x + a.width, b.x + b.width);
	const y2 = Math.min(a.y + a.height, b.y + b.height);
	const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
	if (inter <= 0) return 0;
	const union = a.width * a.height + b.width * b.height - inter;
	return union > 0 ? inter / union : 0;
}

/**
 * Compares two normalized native layout trees (`jsTree` vs `compiledTree`), matching visible
 * elements by `(type, label, identifier)` and then by spatial proximity, returning position shifts,
 * size deltas, and missing/extra elements.
 */
export function diffLayoutTrees(jsTree: LayoutNode, compiledTree: LayoutNode, opts: LayoutDiffOptions = {}): LayoutDiffSummary {
	const posTol = opts.positionTolerance ?? 2;
	const sizeTol = opts.sizeTolerance ?? 2;
	const maxDeltas = opts.maxDeltas ?? 25;

	const jsNodes = flattenVisible(jsTree, opts);
	const compNodes = flattenVisible(compiledTree, opts);
	const usedComp = new Set<number>();
	const pairs: Array<[FlatNode, FlatNode]> = [];
	const unmatchedJs: FlatNode[] = [];

	// Pass 1: exact (type + identifier + normalized label) match, choosing nearest spatial partner when duplicates exist.
	const keyOf = (f: FlatNode) => `${f.node.type}\u0000${f.node.identifier ?? ''}\u0000${f.normLabel}`;
	const compByKey = new Map<string, number[]>();
	for (let i = 0; i < compNodes.length; i++) {
		const f = compNodes[i];
		if (!f.normLabel && !f.node.identifier) continue;
		const k = keyOf(f);
		const bucket = compByKey.get(k);
		if (bucket) bucket.push(i);
		else compByKey.set(k, [i]);
	}

	for (const jf of jsNodes) {
		if (!jf.normLabel && !jf.node.identifier) {
			unmatchedJs.push(jf);
			continue;
		}
		const bucket = compByKey.get(keyOf(jf));
		if (!bucket) {
			unmatchedJs.push(jf);
			continue;
		}
		let bestIdx = -1;
		let bestDist = Infinity;
		for (const ci of bucket) {
			if (usedComp.has(ci)) continue;
			const cf = compNodes[ci];
			const dist = Math.hypot(jf.cx - cf.cx, jf.cy - cf.cy);
			if (dist < bestDist) {
				bestDist = dist;
				bestIdx = ci;
			}
		}
		if (bestIdx >= 0) {
			usedComp.add(bestIdx);
			pairs.push([jf, compNodes[bestIdx]]);
		} else {
			unmatchedJs.push(jf);
		}
	}

	// Pass 2: match remaining anonymous/re-labeled same-type nodes by spatial IoU or close proximity.
	const stillMissing: FlatNode[] = [];
	for (const jf of unmatchedJs) {
		let bestIdx = -1;
		let bestScore = -Infinity;
		for (let ci = 0; ci < compNodes.length; ci++) {
			if (usedComp.has(ci)) continue;
			const cf = compNodes[ci];
			if (cf.node.type !== jf.node.type) continue;
			// Do not pair two elements that both have distinct non-empty labels.
			if (jf.normLabel && cf.normLabel && jf.normLabel !== cf.normLabel) continue;
			const iou = frameIoU(jf.node.frame, cf.node.frame);
			const dist = Math.hypot(jf.cx - cf.cx, jf.cy - cf.cy);
			if (iou < 0.25 && dist > 60) continue;
			const score = iou * 100 - dist * 0.5;
			if (score > bestScore) {
				bestScore = score;
				bestIdx = ci;
			}
		}
		if (bestIdx >= 0) {
			usedComp.add(bestIdx);
			pairs.push([jf, compNodes[bestIdx]]);
		} else {
			stillMissing.push(jf);
		}
	}

	const deltas: LayoutDelta[] = [];
	let shifted = 0;
	let resized = 0;
	let maxShift = 0;
	let maxResize = 0;

	for (const [jf, cf] of pairs) {
		const dx = round1(cf.node.frame.x - jf.node.frame.x);
		const dy = round1(cf.node.frame.y - jf.node.frame.y);
		const dw = round1(cf.node.frame.width - jf.node.frame.width);
		const dh = round1(cf.node.frame.height - jf.node.frame.height);
		const shiftMag = Math.max(Math.abs(dx), Math.abs(dy));
		const resizeMag = Math.max(Math.abs(dw), Math.abs(dh));
		const isShifted = shiftMag > posTol;
		const isResized = resizeMag > sizeTol;
		if (!isShifted && !isResized) continue;
		if (isShifted) {
			shifted++;
			if (shiftMag > maxShift) maxShift = round1(shiftMag);
		}
		if (isResized) {
			resized++;
			if (resizeMag > maxResize) maxResize = round1(resizeMag);
		}
		deltas.push({
			kind: resizeMag > shiftMag && isResized ? 'resized' : 'shifted',
			type: jf.node.type,
			...(jf.normLabel ? { label: jf.normLabel } : {}),
			...(jf.node.identifier ? { identifier: jf.node.identifier } : {}),
			path: jf.path,
			jsFrame: jf.node.frame,
			compiledFrame: cf.node.frame,
			dx,
			dy,
			dw,
			dh,
		});
	}

	for (const jf of stillMissing) {
		deltas.push({
			kind: 'missing',
			type: jf.node.type,
			...(jf.normLabel ? { label: jf.normLabel } : {}),
			...(jf.node.identifier ? { identifier: jf.node.identifier } : {}),
			path: jf.path,
			jsFrame: jf.node.frame,
			dx: 0,
			dy: 0,
			dw: 0,
			dh: 0,
		});
	}

	let extra = 0;
	for (let ci = 0; ci < compNodes.length; ci++) {
		if (usedComp.has(ci)) continue;
		const cf = compNodes[ci];
		extra++;
		deltas.push({
			kind: 'extra',
			type: cf.node.type,
			...(cf.normLabel ? { label: cf.normLabel } : {}),
			...(cf.node.identifier ? { identifier: cf.node.identifier } : {}),
			path: cf.path,
			compiledFrame: cf.node.frame,
			dx: 0,
			dy: 0,
			dw: 0,
			dh: 0,
		});
	}

	const severityOf = (d: LayoutDelta): number => {
		if (d.kind === 'missing') return 10_000 + (d.label ? 500 : 0);
		if (d.kind === 'extra') return 9_000 + (d.label ? 500 : 0);
		return Math.max(Math.abs(d.dx), Math.abs(d.dy), Math.abs(d.dw), Math.abs(d.dh)) + (d.label ? 50 : 0);
	};
	deltas.sort((a, b) => severityOf(b) - severityOf(a));

	return {
		jsNodes: jsNodes.length,
		compiledNodes: compNodes.length,
		matched: pairs.length,
		shifted,
		resized,
		missing: stillMissing.length,
		extra,
		maxShift,
		maxResize,
		deltas: deltas.slice(0, maxDeltas),
	};
}
