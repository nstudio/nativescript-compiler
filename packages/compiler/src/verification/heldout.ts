// Held-out application-level behavioral test generator.
// Synthesizes fresh boundary/stress input scenarios from recorded workflows (empty inputs, Unicode/RTL/emoji,
// long strings, special delimiters, repeated submissions, and network failure fixtures) so JS establishes
// reference behavior and compiled is compared against it beyond hand-authored regression scripts.
import type { RecordedNetworkFixture, VerifyStep } from './recorder.ts';

export interface ScreenSpec {
	name: string;
	steps: VerifyStep[];
}

export interface HeldOutOptions {
	/** Maximum number of held-out scenarios to generate per base screen (default: 4). */
	maxPerScreen?: number;
	/** Deterministic seed controlling variant ordering/selection (default: 1337). */
	seed?: number;
}

export interface HeldOutScenario {
	name: string;
	sourceScreen: string;
	mutationKind: 'empty-input' | 'unicode-input' | 'long-input' | 'special-chars' | 'repeated-submit' | 'whitespace-input';
	description: string;
	steps: VerifyStep[];
}

export interface HeldOutNetworkVariant {
	name: string;
	kind: 'auth-expired-401' | 'server-error-500' | 'empty-payload';
	fixtures: RecordedNetworkFixture[];
}

const INPUT_VARIANTS: ReadonlyArray<{
	kind: HeldOutScenario['mutationKind'];
	slug: string;
	value: string;
	description: string;
}> = [
	{ kind: 'empty-input', slug: 'empty', value: '', description: 'Empty string input boundary' },
	{ kind: 'whitespace-input', slug: 'spaces', value: '   ', description: 'Whitespace-only input boundary' },
	{ kind: 'unicode-input', slug: 'unicode', value: 'Ada 🚀 مرحبا 日本語', description: 'Unicode, emoji, and RTL text input' },
	{ kind: 'long-input', slug: 'long', value: 'A'.repeat(256), description: '256-character long string boundary' },
	{ kind: 'special-chars', slug: 'special', value: `O'Brien <tag>&"100%"`, description: 'Quotes, angle brackets, and delimiter characters' },
];

/** Deterministic mulberry32 PRNG for reproducible held-out scenario ordering. */
function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Generates fresh held-out behavioral scenarios from a list of base verification screens. */
export function generateHeldOutScenarios(baseScreens: readonly ScreenSpec[], opts: HeldOutOptions = {}): HeldOutScenario[] {
	const maxPerScreen = opts.maxPerScreen ?? 4;
	const rng = mulberry32(opts.seed ?? 1337);
	const out: HeldOutScenario[] = [];

	for (const screen of baseScreens) {
		const candidates: HeldOutScenario[] = [];
		const typeIndices = screen.steps.map(([op], i) => (op === 'type' ? i : -1)).filter((i) => i >= 0);

		if (typeIndices.length > 0) {
			const targetIdx = typeIndices[0];
			for (const variant of INPUT_VARIANTS) {
				const steps = screen.steps.map((st, i) => (i === targetIdx ? (['type', variant.value] as VerifyStep) : ([...st] as VerifyStep)));
				candidates.push({
					name: `heldout_${screen.name}_${variant.slug}`,
					sourceScreen: screen.name,
					mutationKind: variant.kind,
					description: `${variant.description} on ${screen.name} step #${targetIdx + 1}`,
					steps,
				});
			}
		}

		// Repeated submission / rapid tap stress on the last interactive tap before the final shot.
		const lastTapIdx = screen.steps
			.map(([op], i) => (op === 'tap' || op === 'tapLabel' ? i : -1))
			.filter((i) => i >= 0)
			.pop();
		if (lastTapIdx !== undefined) {
			const tapStep = screen.steps[lastTapIdx];
			const steps: VerifyStep[] = [];
			for (let i = 0; i < screen.steps.length; i++) {
				steps.push([...screen.steps[i]] as VerifyStep);
				if (i === lastTapIdx) {
					steps.push(['wait', 0.15]);
					steps.push([...tapStep] as VerifyStep);
				}
			}
			candidates.push({
				name: `heldout_${screen.name}_repeat_tap`,
				sourceScreen: screen.name,
				mutationKind: 'repeated-submit',
				description: `Repeated rapid invocation of ${tapStep[0]} on ${screen.name}`,
				steps,
			});
		}

		// Deterministic shuffle of extra candidates while prioritizing empty & unicode boundaries first.
		const prioritized = candidates.slice(0, 2);
		const rest = candidates.slice(2);
		for (let i = rest.length - 1; i > 0; i--) {
			const j = Math.floor(rng() * (i + 1));
			[rest[i], rest[j]] = [rest[j], rest[i]];
		}
		out.push(...[...prioritized, ...rest].slice(0, maxPerScreen));
	}

	return out;
}

/** Synthesizes network fault-injection fixture variants (401 expired auth, 500 server error, empty payload) for held-out testing. */
export function generateHeldOutNetworkVariants(baseFixtures: readonly RecordedNetworkFixture[]): HeldOutNetworkVariant[] {
	if (!baseFixtures.length) return [];
	return [
		{
			name: 'network_auth_expired_401',
			kind: 'auth-expired-401',
			fixtures: baseFixtures.map((f) => ({
				...f,
				status: 401,
				responseBody: { error: 'unauthorized', message: 'Session expired' },
			})),
		},
		{
			name: 'network_server_error_500',
			kind: 'server-error-500',
			fixtures: baseFixtures.map((f) => ({
				...f,
				status: 500,
				responseBody: { error: 'internal_error' },
			})),
		},
		{
			name: 'network_empty_payload',
			kind: 'empty-payload',
			fixtures: baseFixtures.map((f) => ({
				...f,
				status: 200,
				responseBody: {},
			})),
		},
	];
}
