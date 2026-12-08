import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mirror, writeIfChanged } from '../../src/driver/mirror.ts';
import { pluginManifests } from '../../src/targets/android/resources.ts';

test('mirror preserves mtime and inode for unchanged files and removes stale outputs', () => {
	const root = mkdtempSync(join(tmpdir(), 'ns-mirror-test-'));
	try {
		const src = join(root, 'src');
		const dst = join(root, 'dst');
		mkdirSync(join(src, 'sub'), { recursive: true });
		writeFileSync(join(src, 'sub', 'A.kt'), 'class A\n');
		writeFileSync(join(src, 'sub', 'B.kt'), 'class B\n');
		mirror(src, dst);

		const aPath = join(dst, 'sub', 'A.kt');
		const bPath = join(dst, 'sub', 'B.kt');
		const past = new Date(Date.now() - 60_000);
		utimesSync(aPath, past, past);
		utimesSync(bPath, past, past);
		const aBefore = statSync(aPath);

		// Second mirror: A.kt unchanged, B.kt removed, C.kt added.
		rmSync(join(src, 'sub', 'B.kt'));
		writeFileSync(join(src, 'sub', 'C.kt'), 'class C\n');
		mirror(src, dst);

		const aAfter = statSync(aPath);
		assert.equal(aAfter.ino, aBefore.ino, 'unchanged file keeps inode');
		assert.equal(Math.trunc(aAfter.mtimeMs), Math.trunc(aBefore.mtimeMs), 'unchanged file keeps mtime');
		assert.equal(existsSync(bPath), false, 'stale file removed');
		assert.equal(existsSync(join(dst, 'sub', 'C.kt')), true, 'new file copied');
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('writeIfChanged skips rewrite when content is identical', () => {
	const root = mkdtempSync(join(tmpdir(), 'ns-write-if-changed-'));
	try {
		const file = join(root, 'build.gradle.kts');
		writeIfChanged(file, 'plugins {}\n');
		const past = new Date(Date.now() - 60_000);
		utimesSync(file, past, past);
		const before = statSync(file);

		writeIfChanged(file, 'plugins {}\n');
		const same = statSync(file);
		assert.equal(Math.trunc(same.mtimeMs), Math.trunc(before.mtimeMs), 'identical write preserves mtime');

		writeIfChanged(file, 'plugins { id("x") }\n');
		const changed = statSync(file);
		assert.notEqual(Math.trunc(changed.mtimeMs), Math.trunc(before.mtimeMs), 'modified write updates file');
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('pluginManifests preserves unchanged plugin manifest mtimes across rebuilds', () => {
	const root = mkdtempSync(join(tmpdir(), 'ns-plugin-manifests-'));
	try {
		const app = join(root, 'app');
		const pluginDir = join(app, 'node_modules', 'demo-plugin', 'platforms', 'android');
		mkdirSync(pluginDir, { recursive: true });
		writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'demo', dependencies: { 'demo-plugin': '1.0.0' } }));
		writeFileSync(join(app, 'node_modules', 'demo-plugin', 'package.json'), JSON.stringify({ name: 'demo-plugin', version: '1.0.0', nativescript: {} }));
		writeFileSync(join(pluginDir, 'AndroidManifest.xml'), '<manifest package="com.demo"><uses-permission android:name="android.permission.VIBRATE" /></manifest>\n');

		const outDir = join(root, 'out', 'plugin-manifests');
		const first = pluginManifests({ app, applicationId: 'org.demo.app', dir: outDir });
		assert.equal(first.length, 1);
		const past = new Date(Date.now() - 60_000);
		utimesSync(first[0], past, past);
		const before = statSync(first[0]);

		const second = pluginManifests({ app, applicationId: 'org.demo.app', dir: outDir });
		assert.deepEqual(second, first);
		const after = statSync(second[0]);
		assert.equal(Math.trunc(after.mtimeMs), Math.trunc(before.mtimeMs), 'unchanged plugin manifest preserves mtime');
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
