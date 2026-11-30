// A plugin's view class over core's View, translated against the generated kit-android: a method overriding one that
// returns a value while returning nothing, and a field under the name of a property core's View has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KIT_ANDROID } from '../../src/driver/paths.ts';
import { modulesDir, translateKotlin } from '../native-build.ts';

const skip = !existsSync(join(KIT_ANDROID, 'generated/kotlin')) ? 'needs the generated kit-android (npm run kit:android)' : !existsSync(join(modulesDir, '@nativescript/core')) ? 'needs the suite modules (npm ci --prefix tests)' : false;

const PLUGIN = `import { View } from '@nativescript/core';

export abstract class ChartBase extends View {
	last = '';

	// @ts-ignore
	public animate(animation?: string) {
		if (!animation) return;
		this.last = animation;
	}

	public borderWidth: number = 1;
}

export class Chart extends ChartBase {}
`;

const APP = `import { Chart } from './plugin/chart';

export function make(): string {
	const c = new Chart();
	c.animate('fade');
	c.borderWidth = 2;
	return c.last + ' ' + c.borderWidth;
}
`;

test("a plugin's View subclass: an override returning nothing returns undefined through core's signature; a field over core's property sets it", { skip }, () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-plugin-kit-'));
	try {
		mkdirSync(join(dir, 'plugin'));
		writeFileSync(join(dir, 'plugin', 'chart.ts'), PLUGIN);
		writeFileSync(join(dir, 'app.ts'), APP);
		const modules = translateKotlin([join(dir, 'app.ts')], join(dir, 'out'), 'app', { plugin: true, assignFields: true, generatedKit: true, copiesChecked: false });
		const code = modules.map((m) => m.code).join('\n');
		const has = (re: RegExp, what: string) => assert.match(code, re, `${what}\n${code}`);
		has(/override fun animate\(animation: Any\?\): JSPromise<Unit>\? \{[^]*?\n\s+return null\n\s+\}/, "the override keeps core's result type, returning undefined");
		assert.doesNotMatch(code, /va[rl] borderWidth\b/, `no field hiding core's borderWidth\n${code}`);
		has(/init \{\n\s+this\.borderWidth = 1\.0\n\s+\}/, "the field's value set through core's property");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
