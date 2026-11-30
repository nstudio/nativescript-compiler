import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { installedPackageDir } from '../adapters/framework.ts';

/** The package a bare module specifier names (`@scope/name/deep` → `@scope/name`). */
export function packageOf(specifier: string): string {
	const parts = specifier.split('/');
	return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/**
 * The file NativeScript's bundler loads for a module specifier: a package's
 * `main` (or a deep path into it), with the platform's `.ios`/`.android`
 * variant before the plain one, then the directory's index; for a package
 * with neither, the ES module its `exports` or `module` names. A package in
 * neither `extraModules` (the app's node_modules) nor `modules` is found as
 * Node resolves it, in the node_modules of the folders above them.
 */
export function runtimeFile(specifier: string, modules: string, platform: 'ios' | 'android', localPackages?: ReadonlyMap<string, string>, extraModules?: string): { packageDir: string; file: string } | null {
	const name = packageOf(specifier);
	const inExtra = extraModules ? join(extraModules, name) : undefined;
	const inModules = join(modules, name);
	const packageDir = inExtra && existsSync(join(inExtra, 'package.json')) ? inExtra : existsSync(join(inModules, 'package.json')) ? inModules : (localPackages?.get(name) ?? installedPackageDir(dirname(extraModules ?? modules), name));
	if (!packageDir || !existsSync(join(packageDir, 'package.json'))) return null;
	const deep = specifier.slice(name.length).replace(/^\//, '');
	const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
	const base = deep ? join(packageDir, deep) : resolve(packageDir, (pkg.main ?? 'index').replace(/\.js$/, ''));
	// Platform-specific NativeScript files (`*.ios.js`, `*.android.js`) take priority over generic `exports`/`module`.
	const platformSpecific = [`${base}.${platform}.js`, join(base, `index.${platform}.js`)].find(isFile);
	if (platformSpecific) return { packageDir, file: platformSpecific };
	// Prefer `exports` (matching browser/import conditions, never node) and `module` (ESM) over CommonJS `main`.
	const esm = exported(pkg.exports, deep ? `./${deep}` : '.') ?? (!deep && typeof pkg.module === 'string' ? pkg.module : null);
	const esmExt = esm?.endsWith('.tsx') ? '.tsx' : esm?.endsWith('.ts') ? '.ts' : esm?.endsWith('.mjs') ? '.mjs' : '.js';
	const esmTarget = esm ? runtimeCandidate(resolve(packageDir, esm), platform, esmExt) : null;
	if (esmTarget) return { packageDir, file: esmTarget };
	const file = (deep ? (asFile(base, platform) ?? entryOf(base, platform)) : null) ?? runtimeCandidate(base, platform);
	if (file) return { packageDir, file };
	return null;
}

const isFile = (f: string) => existsSync(f) && statSync(f).isFile();

function asFile(base: string, platform: 'ios' | 'android'): string | null {
	for (const f of [base.endsWith('.js') ? base : '', `${base}.${platform}.js`, `${base}.js`]) if (f && isFile(f)) return f;
	return null;
}

/**
 * A directory's own package.json entry (a secondary entry point, `pkg/sub`), before its index: `exports['.']`, then
 * the bundler's main fields in the order NativeScript's framework builds set them, `module` then `main`.
 */
function entryOf(dir: string, platform: 'ios' | 'android'): string | null {
	let pkg: { exports?: unknown; module?: unknown; main?: unknown };
	try {
		pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
	} catch {
		return null;
	}
	for (const field of [exported(pkg.exports, '.'), pkg.module, pkg.main]) {
		const f = typeof field === 'string' ? runtimeCandidate(resolve(dir, field), platform, field.endsWith('.mjs') ? '.mjs' : '.js') : null;
		if (f) return f;
	}
	return null;
}

/** Resolves a `package.json` `"imports"` subpath (`#dev`, `#hot`), preferring release (`production`) conditions. */
export function resolvePackageImport(specifier: string, fromFile: string, platform: 'ios' | 'android'): { packageDir: string; file: string } | null {
	if (!specifier.startsWith('#')) return null;
	for (let dir = dirname(fromFile); ; dir = dirname(dir)) {
		const pkgPath = join(dir, 'package.json');
		if (existsSync(pkgPath)) {
			try {
				const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
				const target = matchSubpathMap(pkg.imports, specifier, ['production', 'browser', 'import', 'module', 'default', 'require']);
				if (target) {
					const ext = target.endsWith('.tsx') ? '.tsx' : target.endsWith('.ts') ? '.ts' : target.endsWith('.mjs') ? '.mjs' : '.js';
					const file = runtimeCandidate(resolve(dir, target), platform, ext);
					if (file) return { packageDir: dir, file };
				}
			} catch {}
			return null;
		}
		if (dirname(dir) === dir) break;
	}
	return null;
}

/** Matches an exact or `*`-wildcard entry in a `package.json` `exports` or `imports` map. */
function matchSubpathMap(map: unknown, subpath: string, conditions: readonly string[]): string | null {
	if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
	const record = map as Record<string, unknown>;
	const pick = (e: unknown): string | null => {
		if (typeof e === 'string') return /\.d\.[cm]?ts$/.test(e) ? null : e;
		if (Array.isArray(e)) return e.map(pick).find((x) => x) ?? null;
		if (!e || typeof e !== 'object') return null;
		const r = e as Record<string, unknown>;
		for (const cond of conditions) {
			if (Object.hasOwn(r, cond)) {
				const f = pick(r[cond]);
				if (f) return f;
			}
		}
		return null;
	};
	if (Object.hasOwn(record, subpath)) return pick(record[subpath]);
	let bestKey: string | null = null;
	let bestStar = '';
	for (const key of Object.keys(record)) {
		const star = key.indexOf('*');
		if (star < 0 || key.indexOf('*', star + 1) >= 0) continue;
		const prefix = key.slice(0, star);
		const suffix = key.slice(star + 1);
		if (subpath.length < prefix.length + suffix.length) continue;
		if (!subpath.startsWith(prefix) || (suffix && !subpath.endsWith(suffix))) continue;
		if (!bestKey || prefix.length > bestKey.indexOf('*') || (prefix.length === bestKey.indexOf('*') && key.length > bestKey.length)) {
			bestKey = key;
			bestStar = subpath.slice(prefix.length, suffix ? subpath.length - suffix.length : undefined);
		}
	}
	if (!bestKey) return null;
	const target = pick(record[bestKey]);
	return target ? target.replace(/\*/g, bestStar) : null;
}

/** The file `exports` maps a subpath to under the conditions a bundler importing it sets; type declarations are not one. */
function exported(exports: unknown, subpath: string): string | null {
	if (!exports) return null;
	const subpaths = typeof exports === 'object' && !Array.isArray(exports) && Object.keys(exports).some((k) => k.startsWith('.'));
	const conditions = ['production', 'browser', 'import', 'module', 'default', 'require'];
	if (subpaths) return matchSubpathMap(exports, subpath, conditions);
	if (subpath !== '.') return null;
	return matchSubpathMap({ '.': exports }, '.', conditions);
}

/** `base` as the bundler completes it: `base.ios.js`, `base.js`, `base/index.ios.js`, `base/index.js`. */
export function runtimeCandidate(base: string, platform: 'ios' | 'android', ext = '.js'): string | null {
	const isFile = (f: string) => existsSync(f) && statSync(f).isFile();
	if (base.endsWith(ext) && isFile(base)) return base;
	for (const f of [`${base}.${platform}${ext}`, `${base}${ext}`, join(base, `index.${platform}${ext}`), join(base, `index${ext}`)]) if (isFile(f)) return f;
	return null;
}

/** A relative import in a plugin's source as the bundler resolves it, platform variant first. */
export function runtimeRelative(specifier: string, from: string, platform: 'ios' | 'android'): string | null {
	const base = resolve(dirname(from), specifier);
	for (const ext of ['.ts', '.tsx']) {
		const f = runtimeCandidate(base, platform, ext);
		if (f) return f;
	}
	return null;
}
