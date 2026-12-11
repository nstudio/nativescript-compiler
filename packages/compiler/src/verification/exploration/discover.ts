// Bounded multi-step stateful exploration planner.
// Uses ExplorationGraph + discoverExploreTargets to expand newly discovered screens into multi-step
// interaction paths while avoiding redundant actions and infinite navigation cycles.
import { discoverExploreTargets, type ExploreTarget, type LayoutNode } from '../../tools/verify-layout.ts';
import type { VerifyStep } from '../recorder.ts';
import { ExplorationGraph } from './graph.ts';

export interface StatefulExploreOptions {
	/** Maximum interactive targets expanded per state (default: 4). */
	maxTargetsPerState?: number;
	/** Maximum exploration depth from base screens (default: 2). */
	maxDepth?: number;
	/** Maximum total discovered states allowed in the graph (default: 24). */
	maxStates?: number;
	/** Prefer semantic `tapLabel` over raw coordinates when a stable label is present (default: false for pixel-accurate replay). */
	useTapLabel?: boolean;
}

export interface SynthesizedExploreScreen {
	name: string;
	fromStateId: string;
	targetLabel: string;
	actionKey: string;
	actionStep: VerifyStep;
	depth: number;
	steps: VerifyStep[];
}

function sanitizeSlug(label: string, fallbackIdx: number): string {
	return (
		label
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '_')
			.replace(/^_+|_+$/g, '')
			.slice(0, 20) || `item_${fallbackIdx}`
	);
}

/**
 * Expands a discovered state's layout tree into bounded follow-up probe screens.
 * Each probe replays the shortest known prefix path to `state`, takes a `before` shot,
 * triggers one unexplored safe target, waits for settle, and takes an `after` shot.
 */
export function expandStateProbes(
	graph: ExplorationGraph,
	baseName: string,
	tree: LayoutNode,
	prefixSteps: readonly VerifyStep[],
	depth: number,
	opts: StatefulExploreOptions = {},
): { stateId: string; isNew: boolean; probes: SynthesizedExploreScreen[] } {
	const maxTargets = opts.maxTargetsPerState ?? 4;
	const maxDepth = opts.maxDepth ?? 2;
	const maxStates = opts.maxStates ?? 24;

	const { state, isNew } = graph.observeState(tree, prefixSteps, depth);
	const probes: SynthesizedExploreScreen[] = [];

	if (depth >= maxDepth || graph.getStates().length >= maxStates) {
		return { stateId: state.id, isNew, probes };
	}

	const targets: ExploreTarget[] = discoverExploreTargets(tree, { maxTargets });
	const cleanPrefix = prefixSteps.filter(([op]) => op !== 'shot').map((s) => [...s] as VerifyStep);

	for (let idx = 0; idx < targets.length; idx++) {
		const t = targets[idx];
		const actionStep: VerifyStep = opts.useTapLabel && t.label ? ['tapLabel', t.label] : ['tap', t.x, t.y];
		const actionKey = `${t.type}:${t.label}@${t.x},${t.y}`;
		if (graph.hasExploredAction(state.id, actionKey)) continue;

		const slug = sanitizeSlug(t.label, idx);
		probes.push({
			name: `explore_d${depth + 1}_${baseName}_${state.id.toLowerCase()}_${idx}_${slug}`,
			fromStateId: state.id,
			targetLabel: t.label,
			actionKey,
			actionStep,
			depth: depth + 1,
			steps: [...cleanPrefix, ['shot', 'before'], actionStep, ['wait', 1.2], ['shot', 'after']],
		});
	}

	return { stateId: state.id, isNew, probes };
}

/** Records the outcome of an executed exploration probe in the ExplorationGraph and returns whether a new state was discovered. */
export function recordProbeOutcome(
	graph: ExplorationGraph,
	probe: SynthesizedExploreScreen,
	afterTree: LayoutNode,
): { toStateId: string; isNewState: boolean; isCycle: boolean } {
	const nextPath = probe.steps.filter(([op]) => op !== 'shot');
	const { state: afterState, isNew } = graph.observeState(afterTree, nextPath, probe.depth);
	const isCycle = !isNew;
	graph.addTransition(probe.fromStateId, afterState.id, probe.actionKey, probe.actionStep, isCycle);
	return { toStateId: afterState.id, isNewState: isNew, isCycle };
}
