// Unit tests for `.ns-workspace-schema.json` incremental upgrade reconciliation across iOS and Android workspaces.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
	ANDROID_WORKSPACE_SCHEMA_VERSION,
	IOS_WORKSPACE_SCHEMA_VERSION,
	reconcileWorkspaceSchema,
	WORKSPACE_SCHEMA_FILE,
} from '../../src/driver/workspace-schema.ts';

test('iOS workspace schema proceeds incrementally when unchanged and cleans scaffolding on casing change while preserving translation cache', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-ws-ios-'));
	try {
		const cacheFile = join(dir, '.ns-translation-cache.json');
		writeFileSync(cacheFile, '{"version":1,"entries":{"a":"b"}}\n');
		mkdirSync(join(dir, 'Pods', 'Target Support Files', 'Pods-myapp'), { recursive: true });
		mkdirSync(join(dir, 'myapp.xcodeproj'), { recursive: true });
		mkdirSync(join(dir, 'myapp.xcworkspace'), { recursive: true });
		writeFileSync(join(dir, 'Podfile.lock'), 'PODS:\n');

		const logs: string[] = [];
		const initial = reconcileWorkspaceSchema(
			dir,
			{
				platform: 'ios',
				schemaVersion: IOS_WORKSPACE_SCHEMA_VERSION,
				projectName: 'myapp',
				nestedTargets: ['PluginA'],
				extensions: [],
			},
			(m) => logs.push(m),
		);
		assert.equal(initial.refreshed, false);
		assert.equal(logs.length, 0);
		assert.ok(existsSync(join(dir, WORKSPACE_SCHEMA_FILE)));

		// Identical structural invariants -> no cleanup (even if nestedTargets order differs).
		const same = reconcileWorkspaceSchema(
			dir,
			{
				platform: 'ios',
				schemaVersion: IOS_WORKSPACE_SCHEMA_VERSION,
				projectName: 'myapp',
				nestedTargets: ['PluginA'],
				extensions: [],
			},
			(m) => logs.push(m),
		);
		assert.equal(same.refreshed, false);
		assert.ok(existsSync(join(dir, 'Podfile.lock')));

		// Casing change (`myapp` -> `MyApp`) -> wipes Pods/Podfile.lock/xcodeproj/xcworkspace, preserves translation cache.
		const renamed = reconcileWorkspaceSchema(
			dir,
			{
				platform: 'ios',
				schemaVersion: IOS_WORKSPACE_SCHEMA_VERSION,
				projectName: 'MyApp',
				nestedTargets: ['PluginA'],
				extensions: [],
			},
			(m) => logs.push(m),
		);
		assert.equal(renamed.refreshed, true);
		assert.ok(renamed.reasons.some((r) => r.includes('projectName "myapp" -> "MyApp"')));
		assert.equal(existsSync(join(dir, 'Pods')), false);
		assert.equal(existsSync(join(dir, 'Podfile.lock')), false);
		assert.equal(existsSync(join(dir, 'myapp.xcodeproj')), false);
		assert.equal(existsSync(join(dir, 'myapp.xcworkspace')), false);
		assert.equal(readFileSync(cacheFile, 'utf8'), '{"version":1,"entries":{"a":"b"}}\n');
		assert.equal(logs.length, 1);
		assert.match(logs[0], /preserved \.ns-translation-cache\.json/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('iOS legacy workspace without schema file cleans conflicting legacy project/Pod casing', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-ws-ios-legacy-'));
	try {
		const cacheFile = join(dir, '.ns-translation-cache.json');
		writeFileSync(cacheFile, '{"legacy":true}\n');
		mkdirSync(join(dir, 'Pods', 'Target Support Files', 'Pods-legacyapp'), { recursive: true });
		mkdirSync(join(dir, 'legacyapp.xcodeproj'), { recursive: true });

		const res = reconcileWorkspaceSchema(dir, {
			platform: 'ios',
			schemaVersion: IOS_WORKSPACE_SCHEMA_VERSION,
			projectName: 'LegacyApp',
			nestedTargets: [],
			extensions: [],
		});
		assert.equal(res.refreshed, true);
		assert.equal(existsSync(join(dir, 'Pods')), false);
		assert.equal(existsSync(join(dir, 'legacyapp.xcodeproj')), false);
		assert.equal(readFileSync(cacheFile, 'utf8'), '{"legacy":true}\n');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('Android workspace schema cleans stale package dir & Gradle scaffolding on package rename or schema bump while preserving translation cache', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-ws-android-'));
	try {
		const cacheFile = join(dir, '.ns-translation-cache.json');
		writeFileSync(cacheFile, '{"version":1,"entries":{"kt":"ok"}}\n');
		const oldPkgDir = join(dir, 'src', 'main', 'kotlin', 'org', 'nativescript', 'oldapp');
		mkdirSync(oldPkgDir, { recursive: true });
		writeFileSync(join(oldPkgDir, '__Entry.kt'), 'package org.nativescript.oldapp\n');
		writeFileSync(join(dir, 'build.gradle.kts'), '// old\n');
		writeFileSync(join(dir, 'settings.gradle.kts'), '// old\n');
		mkdirSync(join(dir, 'build', 'outputs'), { recursive: true });

		const init = reconcileWorkspaceSchema(dir, {
			platform: 'android',
			schemaVersion: ANDROID_WORKSPACE_SCHEMA_VERSION,
			projectName: 'oldapp',
			packageName: 'org.nativescript.oldapp',
			applicationId: 'org.nativescript.oldapp.native',
		});
		assert.equal(init.refreshed, false);

		// Package rename & schemaVersion bump -> cleans old package dir, Gradle files, and build/ while keeping translation cache.
		const logs: string[] = [];
		const upgraded = reconcileWorkspaceSchema(
			dir,
			{
				platform: 'android',
				schemaVersion: ANDROID_WORKSPACE_SCHEMA_VERSION + 1,
				projectName: 'newapp',
				packageName: 'org.nativescript.newapp',
				applicationId: 'com.example.newapp',
			},
			(m) => logs.push(m),
		);
		assert.equal(upgraded.refreshed, true);
		assert.ok(upgraded.reasons.some((r) => r.includes('schemaVersion')));
		assert.ok(upgraded.reasons.some((r) => r.includes('packageName')));
		assert.equal(existsSync(oldPkgDir), false);
		assert.equal(existsSync(join(dir, 'build.gradle.kts')), false);
		assert.equal(existsSync(join(dir, 'build')), false);
		assert.equal(readFileSync(cacheFile, 'utf8'), '{"version":1,"entries":{"kt":"ok"}}\n');
		assert.equal(logs.length, 1);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
