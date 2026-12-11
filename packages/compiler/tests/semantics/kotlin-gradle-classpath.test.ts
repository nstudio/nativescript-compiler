// Tests for Gradle-backed Android compileClasspath resolution, deterministic fingerprinting, disk caching,
// app.gradle fallback extraction, and dynamic version range matching in ClassPath.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { androidClassPath, androidClasspathFingerprint, extractGradleMavenCoords, resolveAndroidGradleClasspath } from '../../src/kotlin/native/classpath.ts';
import { ClassPath } from '../../src/kotlin/native/classfiles.ts';

function buildTinyJar(dir: string, pkgPath: string, className: string, jarPath: string): void {
	const srcDir = join(dir, 'src', pkgPath);
	const outDir = join(dir, 'classes');
	mkdirSync(srcDir, { recursive: true });
	mkdirSync(outDir, { recursive: true });
	const pkgName = pkgPath.replace(/\//g, '.');
	const javaFile = join(srcDir, `${className}.java`);
	writeFileSync(javaFile, `package ${pkgName};\npublic class ${className} { public static String ping() { return "ok"; } }\n`);
	execFileSync('javac', ['--release', '17', '-d', outDir, javaFile]);
	execFileSync('jar', ['cf', jarPath, '-C', outDir, '.']);
}

test('androidClasspathFingerprint is deterministic and invalidates on dependency or app.gradle changes', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-cp-fp-'));
	try {
		const appGradle = join(dir, 'app.gradle');
		writeFileSync(appGradle, `dependencies { implementation 'com.example:lib:1.0.0' }\n`);
		const base = androidClasspathFingerprint(
			{ archives: [], dependencies: [{ coords: 'org.foo:bar:1.0.0' }], repositories: ['https://repo.example/a'] },
			appGradle,
			join(dir, 'gradle-a'),
		);
		const same = androidClasspathFingerprint(
			{ archives: [], dependencies: [{ coords: 'org.foo:bar:1.0.0' }], repositories: ['https://repo.example/a'] },
			appGradle,
			join(dir, 'gradle-a'),
		);
		assert.equal(base, same);

		// Changing app.gradle invalidates fingerprint.
		writeFileSync(appGradle, `dependencies { implementation 'com.example:lib:1.1.+' }\n`);
		const changedAppGradle = androidClasspathFingerprint(
			{ archives: [], dependencies: [{ coords: 'org.foo:bar:1.0.0' }], repositories: ['https://repo.example/a'] },
			appGradle,
			join(dir, 'gradle-a'),
		);
		assert.notEqual(base, changedAppGradle);

		// Changing gradleCache location invalidates fingerprint.
		writeFileSync(appGradle, `dependencies { implementation 'com.example:lib:1.0.0' }\n`);
		const changedGradleHome = androidClasspathFingerprint(
			{ archives: [], dependencies: [{ coords: 'org.foo:bar:1.0.0' }], repositories: ['https://repo.example/a'] },
			appGradle,
			join(dir, 'gradle-b'),
		);
		assert.notEqual(base, changedGradleHome);

		// Adding an exclude invalidates fingerprint.
		const changedExclude = androidClasspathFingerprint(
			{ archives: [], dependencies: [{ coords: 'org.foo:bar:1.0.0', excludes: [{ group: 'org.old' }] }], repositories: ['https://repo.example/a'] },
			appGradle,
			join(dir, 'gradle-a'),
		);
		assert.notEqual(base, changedExclude);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('resolveAndroidGradleClasspath caches resolved archives and re-resolves when a cached file is removed', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-cp-cache-'));
	try {
		const cacheRoot = join(dir, 'cp-cache');
		const jarA = join(dir, 'transitive-a.jar');
		buildTinyJar(join(dir, 'build-a'), 'com/example/transitive', 'TransitiveHelper', jarA);

		let calls = 0;
		const resolved1 = resolveAndroidGradleClasspath(
			{ archives: [], dependencies: [{ coords: 'com.example:root:1.0.0' }] },
			null,
			{
				cacheRoot,
				gradleCache: join(dir, 'empty-gradle'),
				runGradle: () => {
					calls++;
					return [jarA];
				},
			},
		);
		assert.equal(calls, 1);
		assert.deepEqual(resolved1, [jarA]);

		// Second call with identical inputs hits disk cache with zero Gradle invocations.
		const resolved2 = resolveAndroidGradleClasspath(
			{ archives: [], dependencies: [{ coords: 'com.example:root:1.0.0' }] },
			null,
			{
				cacheRoot,
				gradleCache: join(dir, 'empty-gradle'),
				runGradle: () => {
					calls++;
					return [jarA];
				},
			},
		);
		assert.equal(calls, 1);
		assert.deepEqual(resolved2, [jarA]);

		// Deleting the cached archive on disk invalidates the hit and triggers fresh resolution.
		rmSync(jarA);
		const jarB = join(dir, 'transitive-b.jar');
		buildTinyJar(join(dir, 'build-b'), 'com/example/transitive', 'TransitiveHelper', jarB);
		const resolved3 = resolveAndroidGradleClasspath(
			{ archives: [], dependencies: [{ coords: 'com.example:root:1.0.0' }] },
			null,
			{
				cacheRoot,
				gradleCache: join(dir, 'empty-gradle'),
				runGradle: () => {
					calls++;
					return [jarB];
				},
			},
		);
		assert.equal(calls, 2);
		assert.deepEqual(resolved3, [jarB]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('resolveAndroidGradleClasspath retries with extracted app.gradle coords when direct apply fails', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-cp-fallback-'));
	try {
		const appGradle = join(dir, 'app.gradle');
		writeFileSync(
			appGradle,
			`repositories { maven { url "https://maven.example.org/releases" } }\ndependencies {\n  implementation 'com.example:dynamic-sdk:5.+'\n  implementation "com.example:interpolated:$someVar"\n}\n`,
		);
		const jar = join(dir, 'dynamic-sdk.jar');
		buildTinyJar(join(dir, 'build-dyn'), 'com/example/dyn', 'DynamicClient', jar);

		const seenBuildScripts: string[] = [];
		const resolved = resolveAndroidGradleClasspath(
			{ archives: [], dependencies: [] },
			appGradle,
			{
				cacheRoot: join(dir, 'cache'),
				gradleCache: join(dir, 'empty-gradle'),
				runGradle: (projectDir) => {
					const script = readFileSync(join(projectDir, 'build.gradle.kts'), 'utf8');
					seenBuildScripts.push(script);
					if (seenBuildScripts.length === 1) {
						assert.match(script, /apply\(from = /);
						throw new Error('simulated app.gradle evaluation failure');
					}
					assert.doesNotMatch(script, /apply\(from = /);
					assert.match(script, /implementation\("com\.example:dynamic-sdk:5\.\+"\)/);
					assert.doesNotMatch(script, /interpolated/);
					assert.match(script, /https:\/\/maven\.example\.org\/releases/);
					return [jar];
				},
			},
		);
		assert.equal(seenBuildScripts.length, 2);
		assert.deepEqual(resolved, [jar]);
		assert.deepEqual(
			extractGradleMavenCoords(readFileSync(appGradle, 'utf8')).map((c) => c.coords),
			['com.example:dynamic-sdk:5.+'],
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('ClassPath resolves classes from Gradle-resolved archives and matches dynamic version pins in offline fallback', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-cp-dyn-'));
	try {
		// 1. Offline gradleCache dynamic version pin (`5.+` -> selects 5.31.0 over 6.0.0 and 5.10.0)
		const cache = join(dir, 'modules-2', 'files-2.1');
		const v510 = join(cache, 'com.example', 'sdk', '5.10.0', 'abc');
		const v531 = join(cache, 'com.example', 'sdk', '5.31.0', 'def');
		const v600 = join(cache, 'com.example', 'sdk', '6.0.0', 'ghi');
		mkdirSync(v510, { recursive: true });
		mkdirSync(v531, { recursive: true });
		mkdirSync(v600, { recursive: true });
		buildTinyJar(join(dir, 'b510'), 'com/example/sdk', 'V510', join(v510, 'sdk-5.10.0.jar'));
		buildTinyJar(join(dir, 'b531'), 'com/example/sdk', 'V531', join(v531, 'sdk-5.31.0.jar'));
		buildTinyJar(join(dir, 'b600'), 'com/example/sdk', 'V600', join(v600, 'sdk-6.0.0.jar'));

		const cpFallback = new ClassPath([], new Map([['com.example:sdk', '5.+']]), cache);
		assert.ok(cpFallback.get('com/example/sdk/V531'), 'should match highest 5.+ version in offline gradleCache');
		assert.equal(cpFallback.get('com/example/sdk/V600'), null, 'should not pick 6.0.0 when pinned to 5.+');

		// 2. Gradle-resolved archive passed through androidClassPath takes precedence even with empty gradleCache.
		const resolvedJar = join(dir, 'resolved-transitive.jar');
		buildTinyJar(join(dir, 'b-res'), 'com/example/resolved', 'ResolvedClient', resolvedJar);
		const cpResolved = androidClassPath(
			null,
			{ archives: [], dependencies: [{ coords: 'com.example:root:1.0.0' }] },
			null,
			{
				resolveWithGradle: true,
				cacheRoot: join(dir, 'cp-cache'),
				gradleCache: join(dir, 'no-such-cache'),
				runGradle: () => [resolvedJar],
			},
		);
		assert.ok(cpResolved.get('com/example/resolved/ResolvedClient'), 'should load class from Gradle-resolved archive');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
