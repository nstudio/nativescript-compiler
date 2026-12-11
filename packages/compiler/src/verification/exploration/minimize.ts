// Delta-debugging (ddmin) interaction sequence minimizer.
// Given a failing multi-step sequence and a failure predicate, reduces it to a 1-minimal reproducible sequence.
import type { VerifyStep } from '../recorder.ts';

export interface MinimizeOptions {
	/** Maximum predicate evaluations before stopping early (default: 100). */
	maxEvaluations?: number;
	/** Preserve the final `shot` step (default: true when the sequence ends with a shot). */
	preserveFinalShot?: boolean;
}

export interface MinimizeResult {
	originalLength: number;
	minimizedLength: number;
	evaluations: number;
	minimized: VerifyStep[];
	stillFails: boolean;
}

/**
 * Minimizes a failing sequence of VerifySteps using Zeller's ddmin algorithm.
 * Returns the shortest subsequence that still satisfies `fails(candidate) === true`.
 */
export async function minimizeFailingSequence(
	steps: readonly VerifyStep[],
	fails: (candidate: VerifyStep[]) => boolean | Promise<boolean>,
	opts: MinimizeOptions = {},
): Promise<MinimizeResult> {
	const maxEvaluations = opts.maxEvaluations ?? 100;
	const preserveFinalShot = opts.preserveFinalShot !== false && steps.length > 0 && steps[steps.length - 1][0] === 'shot';

	const pinnedTail: VerifyStep[] = preserveFinalShot ? [[...steps[steps.length - 1]] as VerifyStep] : [];
	let body: VerifyStep[] = (preserveFinalShot ? steps.slice(0, -1) : steps).map((s) => [...s] as VerifyStep);

	let evaluations = 0;
	const cache = new Map<string, boolean>();
	const testCandidate = async (candidateBody: VerifyStep[]): Promise<boolean> => {
		const full = [...candidateBody, ...pinnedTail];
		const key = JSON.stringify(full);
		const hit = cache.get(key);
		if (hit !== undefined) return hit;
		if (evaluations >= maxEvaluations) return false;
		evaluations++;
		const res = Boolean(await fails(full));
		cache.set(key, res);
		return res;
	};

	const initialFails = await testCandidate(body);
	if (!initialFails || body.length <= 1) {
		return {
			originalLength: steps.length,
			minimizedLength: body.length + pinnedTail.length,
			evaluations,
			minimized: [...body, ...pinnedTail],
			stillFails: initialFails,
		};
	}

	let n = 2;
	while (body.length >= 2 && evaluations < maxEvaluations) {
		const chunkSize = Math.ceil(body.length / n);
		let reduced = false;

		// 1. Try each individual chunk (aggressive reduction).
		for (let i = 0; i < body.length && evaluations < maxEvaluations; i += chunkSize) {
			const chunk = body.slice(i, i + chunkSize);
			if (chunk.length === body.length) continue;
			if (await testCandidate(chunk)) {
				body = chunk;
				n = 2;
				reduced = true;
				break;
			}
		}
		if (reduced) continue;

		// 2. Try complements (removing one chunk at a time).
		for (let i = 0; i < body.length && evaluations < maxEvaluations; i += chunkSize) {
			const complement = [...body.slice(0, i), ...body.slice(i + chunkSize)];
			if (complement.length === 0 || complement.length === body.length) continue;
			if (await testCandidate(complement)) {
				body = complement;
				n = Math.max(n - 1, 2);
				reduced = true;
				break;
			}
		}
		if (reduced) continue;

		if (n >= body.length) break;
		n = Math.min(body.length, n * 2);
	}

	// Final check: can the entire body be removed (failure reproduces on launch/shot alone)?
	if (pinnedTail.length > 0 && body.length > 0 && evaluations < maxEvaluations) {
		if (await testCandidate([])) {
			body = [];
		}
	}

	const minimized = [...body, ...pinnedTail];
	return {
		originalLength: steps.length,
		minimizedLength: minimized.length,
		evaluations,
		minimized,
		stillFails: true,
	};
}
