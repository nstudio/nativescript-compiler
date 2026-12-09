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

test('runDoctor respects Vite/webpack define keys for process.env and ambient constants', () => {
	const root = mkdtempSync(join(tmpdir(), 'ns-doctor-defines-'));
	try {
		mkdirSync(join(root, 'app'), { recursive: true });
		writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'defines-demo', main: 'app/app.ts', dependencies: {} }));
		writeFileSync(
			join(root, 'vite.config.ts'),
			`export default { define: { 'process.env.API_URL': JSON.stringify('https://api.example.com'), process: { env: { STAGE: '"prod"' } }, __APP_ENV__: '"prod"' } };\n`,
		);
		writeFileSync(
			join(root, 'app', 'env.d.ts'),
			'declare const __DEV__: boolean;\ndeclare const __APP_ENV__: string;\ndeclare const __MISSING_CONST__: string;\n',
		);
		writeFileSync(join(root, 'app', 'ignored.spec.ts'), 'export const f = new Function("return 1");\n');
		writeFileSync(
			join(root, 'app', 'app.ts'),
			[
				'export const dev = __DEV__;',
				'export const a = process.env.API_URL;',
				'export const b = process.env.STAGE;',
				'export const c = process.env.UNCONFIGURED;',
				'export const d = __APP_ENV__;',
				'export const e = __MISSING_CONST__;',
			].join('\n'),
		);

		const report = runDoctor(root, [], { preflight: true });
		assert.ok(report.preflight);
		assert.equal(report.preflight!.filesScanned, 1, 'spec files should be excluded from preflight');
		assert.equal(report.preflight!.byId['function-constructor'], undefined, 'spec file Function() should be ignored');
		assert.equal(report.preflight!.byId['process-env'], 1, 'only UNCONFIGURED should be flagged');
		assert.equal(report.preflight!.byId['undefined-constant'], 1, 'only __MISSING_CONST__ should be flagged');
		assert.ok(report.preflight!.findings.some((f) => f.what.includes('process.env.UNCONFIGURED')));
		assert.ok(!report.preflight!.findings.some((f) => f.what.includes('API_URL') || f.what.includes('STAGE') || f.what.includes('__DEV__')));
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
