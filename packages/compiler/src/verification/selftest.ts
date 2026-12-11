// Verification self-test & compiler mutation testing suite (`ns compile verify selftest`).
// Deliberately plants compiler, runtime, layout, accessibility, behavioral side-effect, evidence,
// and provenance defects to prove the verification gates catch them rather than silently passing.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diffRuntimeFaults, parseRuntimeFaults, type PerfComparison, type ShotReport } from '../tools/verify-diagnostics.ts';
import { diffLayoutTrees, normalizeLayoutNode, type LayoutNode } from '../tools/verify-layout.ts';
import { compareBehavioralTraces } from './comparator.ts';
import { evaluateVerificationGate, type VerificationGateInput, type VerificationGatePolicy, type VerificationOutcome } from './gate.ts';
import { createVerificationManifest, hashFileSha256, validateManifestIntegrity } from './manifest.ts';
import { formatTraceEventLine, parseTraceLogs, type TraceEvent } from './protocol.ts';

export interface MutationCaseResult {
	id: string;
	category: 'control' | 'evidence' | 'layout' | 'accessibility' | 'runtime' | 'behavioral' | 'provenance';
	title: string;
	expectedOutcome: VerificationOutcome;
	actualOutcome: VerificationOutcome;
	detected: boolean;
	detail: string;
}

export interface SelftestReport {
	totalMutants: number;
	detectedMutants: number;
	escapedMutants: number;
	/** Percentage (0..100) of planted defects detected (scoped to this mutation set, excluding the clean control). */
	detectionRatePct: number;
	controlPassed: boolean;
	ok: boolean;
	results: MutationCaseResult[];
}

function baselineTree(): LayoutNode {
	return normalizeLayoutNode({
		type: 'Application',
		frame: { x: 0, y: 0, width: 393, height: 852 },
		children: [
			{ type: 'StaticText', label: 'Checkout', identifier: 'header_title', frame: { x: 16, y: 80, width: 160, height: 32 } },
			{ type: 'TextField', label: 'Promo', identifier: 'promo_input', value: 'SAVE10', frame: { x: 16, y: 140, width: 361, height: 44 } },
			{ type: 'Button', label: 'Save Order', identifier: 'save_btn', frame: { x: 16, y: 740, width: 361, height: 52 } },
		],
	});
}

function baselineEvents(): TraceEvent[] {
	return [
		{ seq: 1, channel: 'lifecycle', screen: 'checkout', target: 'CheckoutPage', action: 'navigatingTo' },
		{ seq: 2, channel: 'lifecycle', screen: 'checkout', target: 'CheckoutPage', action: 'loaded' },
		{ seq: 3, channel: 'state', screen: 'checkout', target: 'cart.coupon', action: 'set', payload: { code: 'SAVE10', discount: undefined } },
		{ seq: 4, channel: 'event', screen: 'checkout', target: 'save_btn', action: 'tap', payload: { index: 1 } },
		{ seq: 5, channel: 'event', screen: 'checkout', target: 'cart', action: 'validated', payload: { ok: true } },
		{
			seq: 6,
			channel: 'network',
			screen: 'checkout',
			target: 'https://api.example.test/v1/orders',
			action: 'request',
			payload: { method: 'POST', url: 'https://api.example.test/v1/orders', headers: { 'content-type': 'application/json' }, body: { total: 42 }, status: 201 },
		},
		{ seq: 7, channel: 'storage', screen: 'checkout', target: 'lastOrderId', action: 'set', payload: { value: 'ord-100' } },
		{
			seq: 8,
			channel: 'sqlite',
			screen: 'checkout',
			target: 'app.db',
			action: 'insert',
			payload: { sql: 'INSERT INTO orders (id, total) VALUES (?, ?)', params: ['ord-100', 42] },
		},
		{
			seq: 9,
			channel: 'sqlite',
			screen: 'checkout',
			target: 'app.db',
			action: 'snapshot',
			payload: { tables: { orders: [{ id: 'ord-100', total: 42 }] } },
		},
		{ seq: 10, channel: 'worker', screen: 'checkout', target: 'sync-worker', action: 'postMessage', payload: { step: 'enqueue' } },
		{ seq: 11, channel: 'worker', screen: 'checkout', target: 'sync-worker', action: 'onmessage', payload: { step: 'acked' } },
		{ seq: 12, channel: 'checkpoint', screen: 'checkout', target: 'cart.saved', action: 'checkpoint', payload: { itemCount: 2, total: 42, note: undefined } },
		{ seq: 13, channel: 'error', screen: 'checkout', target: 'validator', action: 'ValidationError', payload: { code: 'OPTIONAL_HINT' } },
	];
}

function baselinePerf(): PerfComparison {
	return {
		js: { coldLaunchMs: 500, ttiMs: 900, runs: [{ coldLaunchMs: 500, ttiMs: 900 }] },
		compiled: { coldLaunchMs: 420, ttiMs: 820, runs: [{ coldLaunchMs: 420, ttiMs: 820 }] },
		launchDeltaMs: -80,
		launchDeltaPct: -16,
		ttiDeltaMs: -80,
		ttiDeltaPct: -8.9,
		regressed: false,
		reasons: [],
	};
}

function baselineShot(jsTree = baselineTree(), compTree = baselineTree()): ShotReport {
	return {
		screen: 'checkout',
		shot: 'saved',
		width: 393,
		height: 852,
		differ: 0,
		diffPercent: 0,
		maxChannelDelta: 0,
		bbox: null,
		regions: [],
		layout: diffLayoutTrees(jsTree, compTree, { positionTolerance: 2, sizeTolerance: 2 }),
	};
}

function traceFromEvents(build: 'js' | 'compiled', events: readonly TraceEvent[]) {
	const logText = events.map((ev) => formatTraceEventLine(ev)).join('\n');
	return parseTraceLogs(logText, { build, platform: 'ios' });
}

function baseGatePolicy(): VerificationGatePolicy {
	return {
		tolerance: 0,
		strict: true,
		requireLayout: true,
		requirePerformance: true,
		requireBehavioral: true,
	};
}

function baseGateInput(overrides: Partial<VerificationGateInput> = {}): VerificationGateInput {
	const jsTrace = traceFromEvents('js', baselineEvents());
	const compTrace = traceFromEvents('compiled', baselineEvents());
	return {
		platform: 'ios',
		expectedShots: 1,
		shots: [baselineShot()],
		crashes: [],
		runtimeFaults: [],
		stuckTransitions: [],
		performance: baselinePerf(),
		behavioral: compareBehavioralTraces(jsTrace, compTrace),
		evidenceIssues: [],
		...overrides,
	};
}

/**
 * Executes the built-in verification mutation suite and returns a structured detection report.
 * Every mutant plants a concrete compiler, behavioral, layout, evidence, or provenance defect and asserts
 * that the verifier returns the expected fail/incomplete verdict (and that the clean control passes).
 */
export function runVerificationSelftest(): SelftestReport {
	const results: MutationCaseResult[] = [];
	const workDir = mkdtempSync(join(tmpdir(), 'ns-verify-selftest-'));

	const runCase = (
		id: string,
		category: MutationCaseResult['category'],
		title: string,
		expectedOutcome: VerificationOutcome,
		run: () => { outcome: VerificationOutcome; detail: string },
	) => {
		const { outcome, detail } = run();
		results.push({
			id,
			category,
			title,
			expectedOutcome,
			actualOutcome: outcome,
			detected: outcome === expectedOutcome,
			detail,
		});
	};

	try {
		// 0. Clean control baseline must PASS (guards against overly eager false-positive verifiers).
		runCase('control-clean-baseline', 'control', 'Clean identical JS and compiled release', 'pass', () => {
			const res = evaluateVerificationGate(baseGateInput(), baseGatePolicy());
			return { outcome: res.outcome, detail: res.ok ? 'All gates passed cleanly' : res.failures.join('; ') };
		});

		// 1. Missing screenshot pair => INCOMPLETE.
		runCase('evidence-missing-screenshot', 'evidence', 'Missing screenshot pair silently skipped', 'incomplete', () => {
			const res = evaluateVerificationGate(
				baseGateInput({
					expectedShots: 2,
					evidenceIssues: [{ kind: 'missing-screenshot', screen: 'checkout', shot: 'confirm', detail: 'Missing compiled screenshot' }],
				}),
				baseGatePolicy(),
			);
			return { outcome: res.outcome, detail: res.evidenceIssues.map((e) => e.detail).join('; ') };
		});

		// 2. Missing layout tree when layout diff is enabled => INCOMPLETE.
		runCase('evidence-missing-layout', 'evidence', 'Missing native layout tree evidence', 'incomplete', () => {
			const shotNoLayout = baselineShot();
			delete shotNoLayout.layout;
			const res = evaluateVerificationGate(baseGateInput({ shots: [shotNoLayout] }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.evidenceIssues.map((e) => e.detail).join('; ') };
		});

		// 3. Corrupt layout JSON parse error => INCOMPLETE.
		runCase('evidence-corrupt-layout', 'evidence', 'Corrupt/unparseable layout tree JSON', 'incomplete', () => {
			const shotNoLayout = baselineShot();
			delete shotNoLayout.layout;
			const res = evaluateVerificationGate(
				baseGateInput({
					shots: [shotNoLayout],
					evidenceIssues: [{ kind: 'layout-parse-error', screen: 'checkout', shot: 'saved', detail: 'Failed to parse compiled layout JSON' }],
				}),
				baseGatePolicy(),
			);
			return { outcome: res.outcome, detail: res.evidenceIssues.map((e) => e.detail).join('; ') };
		});

		// 4. Missing performance comparison when required => INCOMPLETE.
		runCase('evidence-missing-perf', 'evidence', 'Missing launch/TTI performance metrics when required', 'incomplete', () => {
			const res = evaluateVerificationGate(baseGateInput({ performance: undefined }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.evidenceIssues.map((e) => e.detail).join('; ') };
		});

		// 5. Malformed behavioral trace log line => INCOMPLETE.
		runCase('evidence-malformed-trace', 'evidence', 'Malformed NS_VERIFY_EVENT log line', 'incomplete', () => {
			const jsTrace = traceFromEvents('js', baselineEvents());
			const compLog = baselineEvents().map((e) => formatTraceEventLine(e)).join('\n') + '\nNS_VERIFY_EVENT {"broken": ';
			const compTrace = parseTraceLogs(compLog, { build: 'compiled', platform: 'ios' });
			const res = evaluateVerificationGate(baseGateInput({ behavioral: compareBehavioralTraces(jsTrace, compTrace) }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.evidenceIssues.map((e) => e.detail).join('; ') };
		});

		// 6. Null vs undefined substitution in compiled state/checkpoint.
		runCase('mutant-null-undefined-sub', 'behavioral', 'Translate undefined into null incorrectly', 'fail', () => {
			const mutated = baselineEvents().map((ev) =>
				ev.channel === 'checkpoint' ? { ...ev, payload: { itemCount: 2, total: 42, note: null } } : ev,
			);
			const behavioral = compareBehavioralTraces(traceFromEvents('js', baselineEvents()), traceFromEvents('compiled', mutated));
			const res = evaluateVerificationGate(baseGateInput({ behavioral }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 7. Reversed evaluation / event ordering.
		runCase('mutant-reversed-event-order', 'behavioral', 'Reverse evaluation / event emission order', 'fail', () => {
			const mutated = [...baselineEvents()];
			const i1 = mutated.findIndex((e) => e.channel === 'event' && e.action === 'tap');
			const i2 = mutated.findIndex((e) => e.channel === 'event' && e.action === 'validated');
			[mutated[i1], mutated[i2]] = [mutated[i2], mutated[i1]];
			const behavioral = compareBehavioralTraces(traceFromEvents('js', baselineEvents()), traceFromEvents('compiled', mutated));
			const res = evaluateVerificationGate(baseGateInput({ behavioral }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 8. Skipped property setter (missing state mutation).
		runCase('mutant-skip-property-setter', 'behavioral', 'Skip an application state property setter', 'fail', () => {
			const mutated = baselineEvents().filter((ev) => !(ev.channel === 'state' && ev.target === 'cart.coupon'));
			const behavioral = compareBehavioralTraces(traceFromEvents('js', baselineEvents()), traceFromEvents('compiled', mutated));
			const res = evaluateVerificationGate(baseGateInput({ behavioral }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 9. Suppressed lifecycle callback.
		runCase('mutant-suppress-lifecycle', 'behavioral', 'Suppress a page lifecycle callback', 'fail', () => {
			const mutated = baselineEvents().filter((ev) => !(ev.channel === 'lifecycle' && ev.action === 'loaded'));
			const behavioral = compareBehavioralTraces(traceFromEvents('js', baselineEvents()), traceFromEvents('compiled', mutated));
			const res = evaluateVerificationGate(baseGateInput({ behavioral }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 10. Duplicate HTTP request side effect.
		runCase('mutant-duplicate-http', 'behavioral', 'Duplicate an HTTP POST request', 'fail', () => {
			const base = baselineEvents();
			const netEv = base.find((e) => e.channel === 'network')!;
			const mutated = [...base, { ...netEv, seq: 99 }];
			const behavioral = compareBehavioralTraces(traceFromEvents('js', base), traceFromEvents('compiled', mutated));
			const res = evaluateVerificationGate(baseGateInput({ behavioral }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 11. Mutated storage value (ApplicationSettings).
		runCase('mutant-storage-corruption', 'behavioral', 'Persist wrong ApplicationSettings storage value', 'fail', () => {
			const mutated = baselineEvents().map((ev) =>
				ev.channel === 'storage' && ev.target === 'lastOrderId' ? { ...ev, payload: { value: 'ord-WRONG' } } : ev,
			);
			const behavioral = compareBehavioralTraces(traceFromEvents('js', baselineEvents()), traceFromEvents('compiled', mutated));
			const res = evaluateVerificationGate(baseGateInput({ behavioral }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 12. Corrupted SQLite write / final rows.
		runCase('mutant-sqlite-divergence', 'behavioral', 'Write wrong value into SQLite table', 'fail', () => {
			const mutated = baselineEvents().map((ev) =>
				ev.channel === 'sqlite' && ev.action === 'snapshot' ? { ...ev, payload: { tables: { orders: [{ id: 'ord-100', total: 0 }] } } } : ev,
			);
			const behavioral = compareBehavioralTraces(traceFromEvents('js', baselineEvents()), traceFromEvents('compiled', mutated));
			const res = evaluateVerificationGate(baseGateInput({ behavioral }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 13. Swallowed / removed exception.
		runCase('mutant-swallowed-exception', 'behavioral', 'Remove/swallow an expected exception', 'fail', () => {
			const mutated = baselineEvents().filter((ev) => ev.channel !== 'error');
			const behavioral = compareBehavioralTraces(traceFromEvents('js', baselineEvents()), traceFromEvents('compiled', mutated));
			const res = evaluateVerificationGate(baseGateInput({ behavioral }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 14. Reordered worker messages.
		runCase('mutant-worker-order', 'behavioral', 'Incorrect worker event ordering', 'fail', () => {
			const mutated = [...baselineEvents()];
			const w1 = mutated.findIndex((e) => e.channel === 'worker' && e.action === 'postMessage');
			const w2 = mutated.findIndex((e) => e.channel === 'worker' && e.action === 'onmessage');
			[mutated[w1], mutated[w2]] = [mutated[w2], mutated[w1]];
			const behavioral = compareBehavioralTraces(traceFromEvents('js', baselineEvents()), traceFromEvents('compiled', mutated));
			const res = evaluateVerificationGate(baseGateInput({ behavioral }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 15. Corrupted generated UI layout property (shifted button).
		runCase('mutant-layout-shift', 'layout', 'Corrupt generated UI layout frame (16pt shift)', 'fail', () => {
			const compTree = baselineTree();
			compTree.children[2].frame.y += 16;
			const res = evaluateVerificationGate(baseGateInput({ shots: [baselineShot(baselineTree(), compTree)] }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 16. Accessibility value mismatch (text field value dropped/corrupted).
		runCase('mutant-a11y-value', 'accessibility', 'Corrupt accessibility value on interactive TextField', 'fail', () => {
			const compTree = baselineTree();
			compTree.children[1].value = 'WRONG_CODE';
			const res = evaluateVerificationGate(baseGateInput({ shots: [baselineShot(baselineTree(), compTree)] }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 17. Blank screen / collapsed layout detection.
		runCase('mutant-blank-screen', 'runtime', 'Compiled screen renders blank/uniform canvas', 'fail', () => {
			const shot = baselineShot();
			shot.blankScreen = { jsUniformPct: 35, compiledUniformPct: 99.8, compiledBlank: true, layoutCollapsed: false };
			const res = evaluateVerificationGate(baseGateInput({ shots: [shot] }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 18. Stuck interaction transition.
		runCase('mutant-stuck-transition', 'runtime', 'Tap handler fails to transition screen', 'fail', () => {
			const res = evaluateVerificationGate(
				baseGateInput({
					stuckTransitions: [{ screen: 'checkout', fromShot: 'before', toShot: 'after', action: 'tap(196, 766)', jsChangePct: 45, compiledChangePct: 0.2 }],
				}),
				baseGatePolicy(),
			);
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 19. Compiled-only runtime fault.
		runCase('mutant-runtime-fault', 'runtime', 'Compiled-only uncaught TypeError in device logs', 'fail', () => {
			const jsFaults = parseRuntimeFaults('normal boot', 'checkout');
			const compFaults = parseRuntimeFaults("TypeError: Cannot read properties of undefined (reading 'total')", 'checkout');
			const diffed = diffRuntimeFaults(jsFaults, compFaults);
			const res = evaluateVerificationGate(baseGateInput({ runtimeFaults: diffed }), baseGatePolicy());
			return { outcome: res.outcome, detail: res.failures.join('; ') };
		});

		// 20. Deleted required recording in manifest => INCOMPLETE.
		runCase('mutant-deleted-recording', 'provenance', 'Delete a required verification recording', 'incomplete', () => {
			const recPath = join(workDir, 'session.json');
			writeFileSync(recPath, '{"schemaVersion":1}\n');
			const manifest = createVerificationManifest(
				{
					platform: 'ios',
					compilerVersion: '9.2.0',
					recordingSchemaVersion: 1,
					artifactHashes: { 'session.json': hashFileSha256(recPath) },
				},
				['session.json'],
			);
			rmSync(recPath, { force: true });
			const validation = validateManifestIntegrity(manifest, { baseDir: workDir });
			const res = evaluateVerificationGate(baseGateInput({ manifestValidation: validation }), baseGatePolicy());
			return { outcome: res.outcome, detail: validation.issues.map((i) => i.detail).join('; ') };
		});

		// 21. Tampered recording artifact hash => FAIL.
		runCase('mutant-tampered-recording', 'provenance', 'Tamper with recorded fixture after manifest creation', 'fail', () => {
			const recPath = join(workDir, 'fixture.json');
			writeFileSync(recPath, '{"expected":1}\n');
			const manifest = createVerificationManifest(
				{
					platform: 'ios',
					compilerVersion: '9.2.0',
					recordingSchemaVersion: 1,
					artifactHashes: { 'fixture.json': hashFileSha256(recPath) },
				},
				['fixture.json'],
			);
			writeFileSync(recPath, '{"expected":999}\n');
			const validation = validateManifestIntegrity(manifest, { baseDir: workDir });
			const res = evaluateVerificationGate(baseGateInput({ manifestValidation: validation }), baseGatePolicy());
			return { outcome: res.outcome, detail: validation.issues.map((i) => i.detail).join('; ') };
		});

		// 22. Stale baseline provenance / expired divergence => FAIL.
		runCase('mutant-stale-provenance', 'provenance', 'Silently reuse stale baseline after compiler/core version drift', 'fail', () => {
			const manifest = createVerificationManifest(
				{
					platform: 'ios',
					compilerVersion: '9.1.0',
					coreVersion: '9.1.0',
					recordingSchemaVersion: 1,
					artifactHashes: {},
				},
				[],
				[{ id: 'div-1', scope: 'visual', target: 'checkout/saved', reason: 'Temporary gradient delta', expiresAt: '2025-01-01T00:00:00.000Z' }],
			);
			const validation = validateManifestIntegrity(manifest, {
				current: { platform: 'ios', compilerVersion: '9.2.0', coreVersion: '9.2.0', recordingSchemaVersion: 1 },
				nowMs: Date.parse('2026-12-11T00:00:00.000Z'),
			});
			const res = evaluateVerificationGate(baseGateInput({ manifestValidation: validation }), baseGatePolicy());
			return { outcome: res.outcome, detail: validation.issues.map((i) => i.detail).join('; ') };
		});
	} finally {
		rmSync(workDir, { recursive: true, force: true });
	}

	const control = results.find((r) => r.category === 'control');
	const mutants = results.filter((r) => r.category !== 'control');
	const detectedMutants = mutants.filter((r) => r.detected).length;
	const escapedMutants = mutants.length - detectedMutants;
	const detectionRatePct = mutants.length ? Math.round((detectedMutants / mutants.length) * 1000) / 10 : 100;
	const controlPassed = Boolean(control?.detected);

	return {
		totalMutants: mutants.length,
		detectedMutants,
		escapedMutants,
		detectionRatePct,
		controlPassed,
		ok: controlPassed && escapedMutants === 0,
		results,
	};
}

/** Formats a clear CLI report for `ns compile verify selftest`. */
export function formatSelftestSummary(report: SelftestReport): string {
	const lines: string[] = [
		'',
		'=== ns compile verify selftest (Verification Mutation Suite) ===',
		`Control baseline : ${report.controlPassed ? 'PASS' : 'FAIL'}`,
		`Mutation score   : ${report.detectionRatePct}% (${report.detectedMutants}/${report.totalMutants} planted defects detected, ${report.escapedMutants} escaped)`,
		'',
	];
	for (const r of report.results) {
		const status = r.category === 'control' ? (r.detected ? 'PASS    ' : 'FAIL    ') : r.detected ? 'DETECTED' : 'ESCAPED ';
		lines.push(`  [${status}] [${r.category.padEnd(13)}] ${r.title} (expected=${r.expectedOutcome}, actual=${r.actualOutcome})`);
	}
	lines.push('');
	lines.push(report.ok ? 'SELFTEST PASS: all verification gates detected every planted defect.' : 'SELFTEST FAIL: one or more planted defects escaped detection!');
	return lines.join('\n');
}
