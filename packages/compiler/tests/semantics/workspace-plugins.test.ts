// A plugin in the app's workspace, outside any node_modules, that ships only its TypeScript: reached through the app's
// tsconfig `paths` or through the link npm makes for a `file:` dependency, it is the plugin package an install would
// be, compiled from its source with its native code and typings the app's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProgram } from '../../src/program/program.ts';
import { pathAliases } from '../../src/program/app-paths.ts';
import { PluginSources } from '../../src/plugins/source.ts';
import { pluginNativeAndroid } from '../../src/plugins/native-android.ts';

const modulesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules');
const skip = !existsSync(join(modulesDir, '@nativescript/types-ios')) ? 'needs the suite modules (npm ci --prefix tests)' : false;

const write = (file: string, text: string) => {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
};

/** `packages/charts` (`@ws/charts`, TypeScript only, a Gradle dependency and typings) and `apps/demo` beside it. */
function workspace(route: 'paths' | 'link' | 'both'): { ws: string; app: string; lib: string } {
	const ws = realpathSync(mkdtempSync(join(tmpdir(), 'ns-workspace-plugin-')));
	const lib = join(ws, 'packages', 'charts');
	write(join(lib, 'package.json'), JSON.stringify({ name: '@ws/charts', version: '1.0.0', main: 'index', repository: 'https://example.invalid/never-fetched.git', nativescript: { platforms: { ios: '8.0.0', android: '8.0.0' } } }));
	write(join(lib, 'index.d.ts'), 'export declare function chartLabel(n: number): string;\n');
	write(join(lib, 'index.android.ts'), "import { suffix } from './common';\nexport function chartLabel(n: number): string {\n\treturn n + suffix;\n}\n");
	write(join(lib, 'index.ios.ts'), "import { suffix } from './common';\nexport function chartLabel(n: number): string {\n\treturn n + suffix + '.';\n}\n");
	write(join(lib, 'common.ts'), "export const suffix = '%';\n");
	write(join(lib, 'references.d.ts'), '/// <reference path="./typings/android.d.ts" />\n');
	write(join(lib, 'typings', 'android.d.ts'), 'declare module com { export module example { export class Chart { constructor(); } } }\n');
	write(join(lib, 'platforms', 'android', 'include.gradle'), "dependencies {\n    implementation 'com.example:charts:1.+'\n}\n");
	// The Angular entry's own manifest names another package: the plugin is the folder above whose manifest names it.
	write(join(lib, 'angular', 'package.json'), JSON.stringify({ name: '@ws/charts-angular' }));
	write(join(lib, 'angular', 'index.ts'), "export { chartLabel as angularLabel } from '@ws/charts';\n");

	const app = join(ws, 'apps', 'demo');
	mkdirSync(join(app, 'node_modules', '@ws'), { recursive: true });
	symlinkSync(join(modulesDir, '@nativescript'), join(app, 'node_modules', '@nativescript'), 'dir');
	const linked = route !== 'paths';
	write(join(app, 'package.json'), JSON.stringify({ name: 'demo', dependencies: linked ? { '@ws/charts': 'file:../../packages/charts' } : {} }));
	if (linked) symlinkSync('../../../../packages/charts', join(app, 'node_modules', '@ws', 'charts'), 'dir');
	const paths: Record<string, string[]> = { '~/*': ['./src/*'] };
	if (route !== 'link') {
		paths['@ws/charts'] = ['../../packages/charts/index'];
		paths['@ws/charts/angular'] = ['../../packages/charts/angular/index.ts'];
	}
	write(join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: { module: 'esnext', moduleResolution: 'bundler', paths } }));
	return { ws, app, lib };
}

function build(app: string, user: string, platform: 'ios' | 'android') {
	const said: string[] = [];
	const plugins = new PluginSources({ app, platform, say: (m) => said.push(m) });
	const program = createProgram([user], new Map(), platform, join(app, 'node_modules'), plugins, [], {}, {}, pathAliases(app));
	return { program, plugins, said };
}

for (const route of ['paths', 'link', 'both'] as const) {
	test(`a workspace plugin reached through ${route === 'both' ? 'tsconfig paths and its file: link' : route === 'paths' ? 'tsconfig paths' : 'its file: link'} is acquired from its source, once`, { skip }, () => {
		const { ws, app, lib } = workspace(route);
		try {
			const user = join(app, 'src', 'use.ts');
			write(user, "import { chartLabel } from '@ws/charts';\nimport { angularLabel } from '@ws/charts/angular';\nexport const label = chartLabel(2) + angularLabel(3);\n");
			for (const platform of ['ios', 'android'] as const) {
				const { program, plugins, said } = build(app, user, platform);
				assert.equal(realpathSync(program.resolved(user, '@ws/charts')!), join(lib, `index.${platform}.ts`), platform);
				assert.equal(realpathSync(program.resolved(user, '@ws/charts/angular')!), join(lib, 'angular', 'index.ts'), platform);
				const acquired = plugins.all();
				assert.deepEqual(
					acquired.map((p) => [p.name, p.dir, p.verified]),
					[['@ws/charts', lib, 'shipped']],
					platform,
				);
				assert.ok(said.includes('@ws/charts@1.0.0: source from the package (it ships its TypeScript)'), `${platform}: ${said.join(' | ')}`);
				if (platform === 'android') {
					assert.deepEqual(acquired[0].typings, [join(lib, 'references.d.ts'), join(lib, 'typings', 'android.d.ts')]);
					const native = pluginNativeAndroid(acquired, { app, say: () => {} });
					assert.deepEqual(native.dependencies, [{ configuration: 'implementation', coords: 'com.example:charts:1.+' }]);
				}
			}
		} finally {
			rmSync(ws, { recursive: true, force: true });
		}
	});
}

test('a paths target whose folders no package.json names as the specifier is no plugin', { skip }, () => {
	const { ws, app } = workspace('paths');
	try {
		write(join(ws, 'package.json'), JSON.stringify({ name: 'the-workspace' }));
		write(join(ws, 'tools', 'shared', 'index.ts'), 'export const shared = 1;\n');
		write(join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: { module: 'esnext', moduleResolution: 'bundler', paths: { '@ws/shared': ['../../tools/shared/index.ts'] } } }));
		const user = join(app, 'src', 'use.ts');
		write(user, "import { shared } from '@ws/shared';\nexport const one = shared;\n");
		const { program, plugins } = build(app, user, 'android');
		assert.equal(realpathSync(program.resolved(user, '@ws/shared')!), join(ws, 'tools', 'shared', 'index.ts'));
		assert.deepEqual(plugins.all(), []);
	} finally {
		rmSync(ws, { recursive: true, force: true });
	}
});

test('partial source maps (only sub-entry angular/*.js.map has sourcesContent) do not mask a missing main entry', () => {
	const ws = realpathSync(mkdtempSync(join(tmpdir(), 'ns-partial-maps-')));
	try {
		const app = join(ws, 'app');
		const pkgDir = join(app, 'node_modules', '@ex', 'partial');
		write(join(pkgDir, 'package.json'), JSON.stringify({ name: '@ex/partial', version: '1.0.0', main: 'index' }));
		write(join(pkgDir, 'index.ios.js'), 'export const x = 1;\n');
		write(join(pkgDir, 'index.ios.js.map'), JSON.stringify({ version: 3, file: 'index.ios.js', sources: ['src/index.ios.ts'], mappings: '' }));
		write(join(pkgDir, 'angular', 'index.js'), 'export const ng = 1;\n');
		write(join(pkgDir, 'angular', 'index.js.map'), JSON.stringify({ version: 3, file: 'index.js', sources: ['angular/index.ts'], sourcesContent: ['export const ng = 1;\n'], mappings: '' }));
		const plugins = new PluginSources({ app, platform: 'ios', cache: join(ws, 'cache'), say: () => {} });
		assert.throws(() => plugins.get(pkgDir), /names no repository/);
	} finally {
		rmSync(ws, { recursive: true, force: true });
	}
});
