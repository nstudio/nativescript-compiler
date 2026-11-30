// Packages a workspace's package manager installed in a parent folder's node_modules, not the app's: compiled from where
// Node resolves them from the app's folder, and a package the app imports values from that the build cannot compile
// stops the build, naming the package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProgram } from '../../src/program/program.ts';
import { PluginSources } from '../../src/plugins/source.ts';

const modulesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules');
const skip = !existsSync(join(modulesDir, '@nativescript/types-ios')) ? 'needs the suite modules (npm ci --prefix tests)' : false;

const write = (file: string, text: string) => {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
};

/** A workspace whose app sits four folders below the workspace's node_modules, its own node_modules holding core only. */
function workspace(): { ws: string; app: string; hoisted: string } {
	const ws = mkdtempSync(join(tmpdir(), 'ns-hoisted-'));
	const app = join(ws, 'apps', 'a', 'b', 'app');
	mkdirSync(app, { recursive: true });
	symlinkSync(modulesDir, join(app, 'node_modules'), 'dir');
	write(join(app, 'package.json'), JSON.stringify({ name: 'hoisted-app', dependencies: { 'hoisted-ts': '1.0.0' } }));
	return { ws, app, hoisted: join(ws, 'node_modules') };
}

/** A package shipping its TypeScript beside the JavaScript npm installed, with no `nativescript` key (as rxjs). */
function tsPackage(modules: string, name: string, source: string): string {
	const dir = join(modules, name);
	write(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: 'dist/index.js', types: 'dist/index.d.ts' }));
	write(join(dir, 'dist/index.js'), 'export function hoisted() { return 2; }\n');
	write(join(dir, 'dist/index.d.ts'), 'export declare function hoisted(): number;\n');
	write(join(dir, 'src/index.ts'), source);
	return dir;
}

function build(app: string, user: string, platform: 'ios' | 'android', said: string[] = []) {
	const plugins = new PluginSources({ app, platform, say: (m) => said.push(m) });
	return createProgram([user], new Map(), platform, join(app, 'node_modules'), plugins);
}

const failure = (fn: () => unknown): string => {
	try {
		fn();
	} catch (e) {
		return (e as Error).message;
	}
	return '';
};

test('a package hoisted to a parent folder is compiled from its source', { skip }, () => {
	const { ws, app, hoisted } = workspace();
	try {
		const dir = tsPackage(hoisted, 'hoisted-ts', 'export function hoisted(): number {\n\treturn 2;\n}\n');
		const user = join(app, 'app', 'use.ts');
		write(user, "import { hoisted } from 'hoisted-ts';\nexport const two = hoisted();\n");
		for (const platform of ['ios', 'android'] as const) {
			const said: string[] = [];
			const p = build(app, user, platform, said);
			const resolved = p.resolved(user, 'hoisted-ts');
			assert.equal(resolved && realpathSync(resolved), realpathSync(join(dir, 'src/index.ts')), platform);
			assert.ok(p.pluginFiles.includes(resolved!), platform);
			assert.ok(said.some((m) => m.startsWith('hoisted-ts@1.0.0: source from the package')), `${platform}: ${said.join(' | ')}`);
		}
	} finally {
		rmSync(ws, { recursive: true, force: true });
	}
});

test("a package a hoisted package's source imports and nothing installs stops the build, named", { skip }, () => {
	const { ws, app, hoisted } = workspace();
	try {
		tsPackage(hoisted, 'hoisted-ts', "import { thing } from 'not-installed';\nexport function hoisted(): number {\n\treturn thing + 1;\n}\n");
		const user = join(app, 'app', 'use.ts');
		write(user, "import { hoisted } from 'hoisted-ts';\nexport const two = hoisted();\n");
		for (const platform of ['ios', 'android'] as const) {
			const message = failure(() => build(app, user, platform));
			assert.match(message, /^not-installed: hoisted-ts\/src\/index\.ts imports it, but no copy is installed/m, `${platform}: ${message}`);
		}
	} finally {
		rmSync(ws, { recursive: true, force: true });
	}
});

test('a package installed only as its declarations stops the build where the app reads its values', { skip }, () => {
	const { ws, app, hoisted } = workspace();
	try {
		write(join(hoisted, '@types/typed-only/package.json'), JSON.stringify({ name: '@types/typed-only', version: '1.0.0', types: 'index.d.ts' }));
		write(join(hoisted, '@types/typed-only/index.d.ts'), 'export declare function triple(n: number): number;\nexport interface Tripled {\n\tvalue: number;\n}\n');
		const user = join(app, 'app', 'use.ts');
		write(user, "import { triple } from 'typed-only';\nexport const six = triple(2);\n");
		const message = failure(() => build(app, user, 'ios'));
		assert.match(message, /^typed-only: app\/use\.ts imports it, but no copy is installed/m, message);

		write(user, "import { Tripled } from 'typed-only';\nexport const six: Tripled = { value: 6 };\n");
		assert.equal(failure(() => build(app, user, 'ios')), '', 'an import read only as types needs no installed copy');
	} finally {
		rmSync(ws, { recursive: true, force: true });
	}
});
