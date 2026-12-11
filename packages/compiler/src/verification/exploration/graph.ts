// Stateful application exploration graph: fingerprints UI states from native layout trees,
// tracks multi-step transitions, detects navigation cycles, and exports reproducible Mermaid/JSON graphs.
import { createHash } from 'node:crypto';
import type { LayoutNode } from '../../tools/verify-layout.ts';
import type { VerifyStep } from '../recorder.ts';

export interface ExplorationState {
	id: string;
	fingerprint: string;
	label: string;
	nodeCount: number;
	/** Canonical action sequence from app launch to reach this state. */
	pathSteps: VerifyStep[];
	depth: number;
	visitCount: number;
}

export interface ExplorationEdge {
	from: string;
	to: string;
	action: string;
	step: VerifyStep;
	isCycle: boolean;
}

export interface SerializedExplorationGraph {
	states: ExplorationState[];
	edges: ExplorationEdge[];
	cyclesDetected: number;
}

const IGNORED_FINGERPRINT_TYPES = new Set(['StatusBar', 'Keyboard']);
const CLOCK_LIKE_RE = /^\d{1,2}:\d{2}(?:\s*[AP]M)?$/i;

/**
 * Computes a deterministic structural + semantic state fingerprint from a native LayoutNode tree.
 * Ignores status bars, keyboards, clock labels, and minor 1-2px layout jitter so identical screens hash identically.
 */
export function fingerprintLayoutTree(root: LayoutNode): { fingerprint: string; summaryLabel: string; nodeCount: number } {
	const signatures: string[] = [];
	const labels: string[] = [];

	const walk = (n: LayoutNode, depth: number): void => {
		if (IGNORED_FINGERPRINT_TYPES.has(n.type)) return;
		const { width, height, x, y } = n.frame;
		if (width > 0.5 && height > 0.5) {
			const cleanLabel = (n.label ?? '').replace(/\s+/g, ' ').trim();
			const stableLabel = cleanLabel && !CLOCK_LIKE_RE.test(cleanLabel) ? cleanLabel.slice(0, 40) : '';
			const id = (n.identifier ?? '').trim();
			if (stableLabel || id || n.children.length === 0) {
				// Coarse spatial bucket (20pt/px grid) avoids false state splits on slight animations/fonts.
				const bx = Math.round(x / 20);
				const by = Math.round(y / 20);
				signatures.push(`${depth}:${n.type}:${id}:${stableLabel}@${bx},${by}`);
				if (stableLabel && labels.length < 3) labels.push(stableLabel);
			}
		}
		for (const c of n.children) walk(c, depth + 1);
	};
	walk(root, 0);

	const fingerprint = createHash('sha256').update(signatures.join('\n')).digest('hex').slice(0, 16);
	const summaryLabel = labels.length ? labels.join(' | ').slice(0, 48) : `state_${fingerprint.slice(0, 6)}`;
	return { fingerprint, summaryLabel, nodeCount: signatures.length };
}

/** Stateful directed graph of explored application screens and interaction transitions. */
export class ExplorationGraph {
	private readonly statesByFp = new Map<string, ExplorationState>();
	private readonly statesById = new Map<string, ExplorationState>();
	private readonly edges: ExplorationEdge[] = [];
	private readonly edgeKeys = new Set<string>();
	private nextId = 1;
	private cycles = 0;

	/** Registers a layout tree as a state node; returns the state and whether it was newly discovered. */
	observeState(tree: LayoutNode, pathSteps: readonly VerifyStep[], depth: number): { state: ExplorationState; isNew: boolean } {
		const { fingerprint, summaryLabel, nodeCount } = fingerprintLayoutTree(tree);
		const existing = this.statesByFp.get(fingerprint);
		if (existing) {
			existing.visitCount++;
			if (pathSteps.length < existing.pathSteps.length) {
				existing.pathSteps = pathSteps.map((s) => [...s] as VerifyStep);
				existing.depth = depth;
			}
			return { state: existing, isNew: false };
		}
		const id = `S${this.nextId++}`;
		const state: ExplorationState = {
			id,
			fingerprint,
			label: summaryLabel,
			nodeCount,
			pathSteps: pathSteps.map((s) => [...s] as VerifyStep),
			depth,
			visitCount: 1,
		};
		this.statesByFp.set(fingerprint, state);
		this.statesById.set(id, state);
		return { state, isNew: true };
	}

	/** Records a transition edge between two states, flagging self-loops and revisits as cycles. */
	addTransition(fromId: string, toId: string, action: string, step: VerifyStep, isCycle: boolean): ExplorationEdge {
		const edgeKey = `${fromId}->${toId}:${action}`;
		if (isCycle) this.cycles++;
		const edge: ExplorationEdge = { from: fromId, to: toId, action, step: [...step] as VerifyStep, isCycle };
		if (!this.edgeKeys.has(edgeKey)) {
			this.edgeKeys.add(edgeKey);
			this.edges.push(edge);
		}
		return edge;
	}

	hasExploredAction(fromId: string, action: string): boolean {
		return this.edges.some((e) => e.from === fromId && e.action === action);
	}

	getState(id: string): ExplorationState | undefined {
		return this.statesById.get(id);
	}

	getStates(): ExplorationState[] {
		return [...this.statesById.values()];
	}

	getEdges(): ExplorationEdge[] {
		return [...this.edges];
	}

	getCyclesDetected(): number {
		return this.cycles;
	}

	toJSON(): SerializedExplorationGraph {
		return {
			states: this.getStates(),
			edges: this.getEdges(),
			cyclesDetected: this.cycles,
		};
	}

	/** Renders a Mermaid flowchart diagram of the discovered application navigation graph. */
	toMermaid(): string {
		const esc = (s: string) => s.replace(/"/g, "'").replace(/[\r\n]+/g, ' ');
		const lines = ['flowchart TD'];
		for (const st of this.statesById.values()) {
			lines.push(`    ${st.id}["${esc(st.label)}"]`);
		}
		for (const e of this.edges) {
			const arrow = e.isCycle ? '-.->' : '-->';
			lines.push(`    ${e.from} ${arrow}|"${esc(e.action)}"| ${e.to}`);
		}
		return lines.join('\n');
	}
}
