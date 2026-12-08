import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mapKotlinDiagnostics } from '../../src/kotlin/diagnostics.ts';
import { mapSwiftDiagnostics } from '../../src/swift/diagnostics.ts';
import { formatNativeBuildSummary, summarizeNativeErrors } from '../../src/driver/native-diagnostics.ts';

test('mapSwiftDiagnostics resolves #sourceLocation and header fallback for generated Swift files', () => {
	const proj = mkdtempSync(join(tmpdir(), 'ns-swift-diag-'));
	try {
		const sources = join(proj, 'Sources');
		mkdirSync(sources, { recursive: true });
		const swiftFile = join(sources, 'Home.swift');
		writeFileSync(
			swiftFile,
			[
				'// Compiled by ns-compiled from src/home.ts; edit that file, not this one.',
				'import Foundation',
				'final class Home {',
				'    #sourceLocation(file: "src/home.ts", line: 42)',
				'    func bad() { let x: Int = "oops" }',
				'    #sourceLocation()',
				'    var broken: BadType',
				'}',
			].join('\n'),
		);
		const log = [
			`${swiftFile}:5:31: error: cannot convert value of type 'String' to specified type 'Int'`,
			`${swiftFile}:7:17: error: cannot find type 'BadType' in scope`,
			`/other/repo/Foo.swift:9:2: error: untouched external error`,
		].join('\n');
		const mapped = mapSwiftDiagnostics(log, proj);
		assert.match(mapped, /^src\/home\.ts:42: error: cannot convert value of type 'String' to specified type 'Int' \(Home\.swift:5:31\)$/m);
		assert.match(mapped, /^src\/home\.ts:1: error: cannot find type 'BadType' in scope \(Home\.swift:7:17\)$/m);
		assert.match(mapped, /^\/other\/repo\/Foo\.swift:9:2: error: untouched external error$/m);
	} finally {
		rmSync(proj, { recursive: true, force: true });
	}
});

test('mapKotlinDiagnostics maps file:// and plain paths using source-lines.json', () => {
	const proj = mkdtempSync(join(tmpdir(), 'ns-kt-diag-'));
	try {
		writeFileSync(
			join(proj, 'source-lines.json'),
			JSON.stringify({
				package: 'org.nativescript.demo',
				files: {
					'Home.kt': [
						[10, 'src/home.ts', 18],
						[20, 'src/home.ts', 31],
					],
				},
			}),
		);
		const ktPath = join(proj, 'src', 'main', 'kotlin', 'org', 'nativescript', 'demo', 'Home.kt').replace(/\\/g, '/');
		const log = [
			`e: file://${ktPath}:14:9 Unresolved reference 'foo'.`,
			`w: file://${ktPath}:22:5 Unchecked cast.`,
			`e: file:///outside/project/Other.kt:3:1 Untouched.`,
		].join('\n');
		const mapped = mapKotlinDiagnostics(log, proj);
		assert.match(mapped, /^e: src\/home\.ts:18: Unresolved reference 'foo'\. \(Home\.kt:14:9\)$/m);
		assert.match(mapped, /^w: src\/home\.ts:31: Unchecked cast\. \(Home\.kt:22:5\)$/m);
		assert.match(mapped, /^e: file:\/\/\/outside\/project\/Other\.kt:3:1 Untouched\.$/m);
	} finally {
		rmSync(proj, { recursive: true, force: true });
	}
});

test('summarizeNativeErrors and formatNativeBuildSummary separate codegen errors from native errors', () => {
	const androidLog = [
		`e: src/home.ts:18: Argument type mismatch. (Home.kt:14:9)`,
		`e: src/home.ts:18: Argument type mismatch. (Home.kt:14:9)`,
		`FAILURE: Build failed with an exception.`,
	].join('\n');
	const summary = summarizeNativeErrors('android', androidLog);
	assert.equal(summary.generatedErrors.length, 1);
	assert.equal(summary.generatedErrors[0].source, 'src/home.ts:18');
	assert.equal(summary.generatedErrors[0].generated, 'Home.kt:14:9');
	assert.equal(summary.nativeErrors.length, 1);

	const formatted = formatNativeBuildSummary('android', androidLog);
	assert.match(formatted, /Compiled TypeScript codegen errors \(1\):/);
	assert.match(formatted, /src\/home\.ts:18: Argument type mismatch\. \[Home\.kt:14:9\]/);
	assert.match(formatted, /Native project \/ dependency errors \(1\):/);
	assert.match(formatted, /github\.com\/nstudio\/nativescript-compiler\/issues/);

	const iosLog = [
		`src/detail.ts:77: error: cannot find 'missing' in scope (Detail.swift:120:14)`,
		`ld: framework not found FooSDK`,
	].join('\n');
	const iosSummary = summarizeNativeErrors('ios', iosLog);
	assert.equal(iosSummary.generatedErrors.length, 1);
	assert.equal(iosSummary.nativeErrors.length, 1);
});
