import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runDoctor } from '../../src/tools/doctor.ts';

test('runDoctor reports preflight refusals, plugin inventory, and readiness verdict', () => {
	const root = mkdtempSync(join(tmpdir(), 'ns-doctor-scorecard-'));
	try {
		mkdirSync(join(root, 'app'), { recursive: true });
		writeFileSync(
			join(root, 'package.json'),
			JSON.stringify({
				name: 'doctor-demo',
				main: 'app/app.ts',
				dependencies: {},
			}),
		);
		writeFileSync(
			join(root, 'app', 'app.ts'),
			['export function run(code: string) {', '  return eval(code);', '}', 'export const x = new Proxy({}, {});'].join('\n'),
		);

		const report = runDoctor(root, [], { preflight: true });
		assert.equal(report.readiness, 'blocked');
		assert.ok(report.preflight, 'preflight summary present');
		assert.equal(report.preflight!.filesScanned, 1);
		assert.equal(report.preflight!.byId.eval, 1);
		assert.equal(report.preflight!.byId.proxy, 1);
		assert.ok(report.checks.some((c) => c.category === 'preflight' && c.status === 'error' && c.message.includes('[eval]')));

		const skipped = runDoctor(root, [], { preflight: false });
		assert.equal(skipped.preflight, undefined);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('runDoctor reports clean preflight scan for valid TypeScript app', () => {
	const root = mkdtempSync(join(tmpdir(), 'ns-doctor-clean-'));
	try {
		mkdirSync(join(root, 'app'), { recursive: true });
		writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'clean-demo', main: 'app/app.ts', dependencies: {} }));
		writeFileSync(join(root, 'app', 'app.ts'), 'export const greet = (name: string): string => `hi ${name}`;\n');

		const report = runDoctor(root, [], { preflight: true });
		assert.ok(report.preflight);
		assert.equal(report.preflight!.filesScanned, 1);
		assert.equal(report.preflight!.findings.length, 0);
		assert.ok(report.checks.some((c) => c.category === 'preflight' && c.status === 'ok'));
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
