// Verification self-test & compiler mutation suite tests (`ns compile verify selftest`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { formatSelftestSummary, runVerificationSelftest, type SelftestReport } from '../../src/verification/selftest.ts';

test('runVerificationSelftest detects 100% of planted compiler, behavioral, layout, evidence, and provenance defects', () => {
	const report = runVerificationSelftest();
	assert.equal(report.controlPassed, true, 'clean control baseline must pass');
	assert.ok(report.totalMutants >= 20, `expected at least 20 planted defects, got ${report.totalMutants}`);
	assert.equal(
		report.escapedMutants,
		0,
		`escaped mutants: ${report.results
			.filter((r) => !r.detected)
			.map((r) => `${r.id} (expected ${r.expectedOutcome}, got ${r.actualOutcome})`)
			.join(', ')}`,
	);
	assert.equal(report.detectionRatePct, 100);
	assert.equal(report.ok, true);

	const formatted = formatSelftestSummary(report);
	assert.match(formatted, /Mutation score\s*:\s*100%/);
	assert.match(formatted, /SELFTEST PASS/);
});

test('ns-compiled-verify --selftest --json exits 0 and emits valid SelftestReport JSON', () => {
	const bin = resolve(import.meta.dirname, '../../bin/ns-compiled-verify.js');
	const stdout = execFileSync(process.execPath, [bin, '--selftest', '--json'], { encoding: 'utf8' });
	const parsed = JSON.parse(stdout) as SelftestReport;
	assert.equal(parsed.ok, true);
	assert.equal(parsed.escapedMutants, 0);
	assert.equal(parsed.controlPassed, true);
});
