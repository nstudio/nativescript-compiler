#!/usr/bin/env node
/**
 * Snapshots NativeScript/NativeScript at one ref for local kit generation, so `npm run kit` / `npm run kit:android`
 * read the same core the publish workflow checks out with `core_ref`.
 *
 *   node scripts/core-snapshot.mjs <ref> [--out <dir>]
 *
 * <ref> is a branch, tag or SHA of NativeScript/NativeScript. The snapshot (default ~/.cache/ns-core-snapshots/<sha>,
 * or $NS_CORE_SNAPSHOTS/<sha>) is a sparse, detached worktree of a cached blob-less clone holding packages/core,
 * packages/types-ios and packages/types-android at that commit, so the generators' `git rev-parse HEAD` records the
 * real core commit in the kit manifests. Beside them:
 *   dist/packages/core  the published @nativescript/core whose version packages/core/package.json names, in place of
 *                       `nx run core:build` (same layout, incl. platforms/ios TNSWidgets.xcframework + src/module.modulemap)
 *   node_modules        core's dependencies where `npm ci` at core's root puts them: the hoisted versions its
 *                       package-lock.json pins, plus the nested copy kit generation compiles a package from when the
 *                       hoisted one does not publish its TypeScript (css-what)
 * A complete snapshot for the same SHA is reused.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const CORE_GIT = 'https://github.com/NativeScript/NativeScript.git';
const PATHS = ['packages/core', 'packages/types-ios', 'packages/types-android'];
const MARKER = '.ns-core-snapshot.json';

const args = process.argv.slice(2);
const option = (name) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : undefined;
};
const ref = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
if (!ref || args.includes('--help') || args.includes('-h')) {
	console.error('usage: node scripts/core-snapshot.mjs <ref> [--out <dir>]   (ref: NativeScript/NativeScript branch, tag or SHA)');
	process.exit(ref ? 0 : 2);
}

const cacheRoot = resolve(process.env.NS_CORE_SNAPSHOTS ?? join(homedir(), '.cache', 'ns-core-snapshots'));
const repo = join(cacheRoot, 'repo');

const run = (cmd, argv, opts = {}) => (execFileSync(cmd, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts }) ?? '').trim();
const git = (argv, opts) => run('git', argv, opts);
const tryGit = (argv, cwd = repo) => {
	const r = spawnSync('git', argv, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
	return r.status === 0 ? r.stdout.trim() : null;
};
const fail = (msg) => {
	console.error(`core-snapshot: ${msg}`);
	process.exit(1);
};
const log = (msg) => console.error(`core-snapshot: ${msg}`);

// --- the cached clone, and the ref as a SHA ---
mkdirSync(cacheRoot, { recursive: true });
const isFullSha = /^[0-9a-f]{40}$/i.test(ref);
if (!existsSync(join(repo, 'HEAD'))) {
	log(`cloning ${CORE_GIT} (blob-less) into ${repo}`);
	git(['clone', '--bare', '--filter=blob:none', CORE_GIT, repo], { stdio: ['ignore', 'inherit', 'inherit'] });
	git(['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'], { cwd: repo });
}
const resolveLocal = () => {
	for (const candidate of [`refs/remotes/origin/${ref}`, `refs/tags/${ref}`, ref]) {
		const sha = tryGit(['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`]);
		if (sha) return sha;
	}
	return null;
};
if (!(isFullSha && resolveLocal())) {
	log('fetching NativeScript/NativeScript');
	git(['fetch', '--prune', '--filter=blob:none', 'origin', '+refs/heads/*:refs/remotes/origin/*', '+refs/tags/*:refs/tags/*'], { cwd: repo, stdio: ['ignore', 'inherit', 'inherit'] });
}
let sha = resolveLocal();
// A full SHA on no branch (a PR's commit): GitHub serves it by name.
if (!sha && isFullSha && tryGit(['fetch', '--filter=blob:none', 'origin', ref]) !== null) sha = resolveLocal();
if (!sha) fail(`'${ref}' is not a branch, tag or commit of NativeScript/NativeScript`);
console.log(`core ref ${ref} -> ${sha}`);

const out = resolve(option('--out') ?? join(cacheRoot, sha));

// --- reuse ---
const readMarker = () => {
	try {
		return JSON.parse(readFileSync(join(out, MARKER), 'utf8'));
	} catch {
		return null;
	}
};
const complete = (m) => m && m.sha === sha && [...PATHS.map((p) => join(p, 'package.json')), 'dist/packages/core/index.d.ts', 'node_modules'].every((p) => existsSync(join(out, p)));
const printUsage = (m) => {
	console.log(`\nsnapshot of NativeScript/NativeScript ${sha} (@nativescript/core ${m.coreVersion}) in ${out}`);
	if (m.declarationsFrom !== sha) console.log(`note: dist/packages/core is @nativescript/core@${m.coreVersion} as published from ${m.declarationsFrom ?? 'an unknown commit'}, not built from ${sha}`);
	console.log(`\nGenerate the kits from it:\n  NS_CORE_REPO=${out} npm run kit\n  NS_CORE_REPO=${out} npm run kit:android -- --gradle`);
};
const existing = readMarker();
if (complete(existing)) {
	log('reusing the existing snapshot');
	printUsage(existing);
	process.exit(0);
}

// --- the sources: a sparse worktree at the commit ---
git(['worktree', 'prune'], { cwd: repo });
if (existsSync(out) && readdirSync(out).length) {
	const ours = existing?.sha || tryGit(['rev-parse', '--git-common-dir'], out) === repo;
	if (existing && existing.sha !== sha) fail(`${out} holds the snapshot of ${existing.sha}: pass another --out, or delete it`);
	if (!ours) fail(`${out} exists and is not a core snapshot: pass another --out`);
	log(`replacing the incomplete snapshot in ${out}`);
	if (tryGit(['worktree', 'remove', '--force', out]) === null) rmSync(out, { recursive: true, force: true });
	git(['worktree', 'prune'], { cwd: repo });
}
log(`checking out ${PATHS.join(', ')} at ${sha.slice(0, 10)} into ${out}`);
git(['worktree', 'add', '--no-checkout', '--detach', out, sha], { cwd: repo });
git(['sparse-checkout', 'set', '--no-cone', ...PATHS.map((p) => `/${p}/`)], { cwd: out });
git(['reset', '--hard', '--quiet', sha], { cwd: out });
for (const p of PATHS) if (!existsSync(join(out, p, 'package.json'))) fail(`${p} is missing at ${sha}`);

const corePkg = JSON.parse(readFileSync(join(out, 'packages/core/package.json'), 'utf8'));
const coreVersion = corePkg.version;

// --- dist/packages/core: the published package of that version ---
const view = spawnSync('npm', ['view', `@nativescript/core@${coreVersion}`, 'version', 'gitHead', '--json'], { encoding: 'utf8' });
let published = null;
try {
	published = view.status === 0 ? JSON.parse(view.stdout) : null;
} catch {}
if (!published || published.version !== coreVersion) {
	fail(
		`@nativescript/core@${coreVersion} (packages/core/package.json at ${sha.slice(0, 10)}) is not on npm, so its declarations must be built:\n` +
			`  git clone ${CORE_GIT} core && cd core && git checkout ${sha}\n` +
			`  npm ci && npx nx run core:build\n` +
			`  NS_CORE_REPO=$PWD npm run kit   (from this repository)`,
	);
}
const declarationsFrom = published.gitHead ?? null;
if (declarationsFrom !== sha) log(`warning: @nativescript/core@${coreVersion} was published from ${declarationsFrom ?? 'an unknown commit'}, not ${sha}; its declarations may not match the sources`);
/** Unpacks the published `spec` (npm's cache verifies its integrity); `accept` sees the package dir before it moves to `dest`. */
const unpack = (spec, dest, accept = () => true) => {
	const download = mkdtempSync(join(cacheRoot, 'download-'));
	try {
		const tgz = run('npm', ['pack', spec, '--silent', '--pack-destination', download]).split('\n').pop();
		const extract = join(download, 'x');
		mkdirSync(extract);
		run('tar', ['-xzf', join(download, tgz), '-C', extract]);
		if (!accept(join(extract, 'package'))) return false;
		rmSync(dest, { recursive: true, force: true });
		mkdirSync(dirname(dest), { recursive: true });
		renameSync(join(extract, 'package'), dest);
		return true;
	} finally {
		rmSync(download, { recursive: true, force: true });
	}
};
const dist = join(out, 'dist/packages/core');
unpack(`@nativescript/core@${coreVersion}`, dist);
for (const f of ['index.d.ts', 'platforms/ios/src/module.modulemap', 'platforms/android/widgets-release.aar']) if (!existsSync(join(dist, f))) fail(`the published @nativescript/core@${coreVersion} has no ${f}`);
if (!readdirSync(join(dist, 'platforms/ios')).some((f) => f.endsWith('.xcframework'))) fail(`the published @nativescript/core@${coreVersion} has no platforms/ios/*.xcframework`);

// --- node_modules: core's dependencies laid out as `npm ci` at core's root (the publish workflow) leaves them ---
const lockText = tryGit(['show', `${sha}:package-lock.json`], out);
const lock = lockText ? (JSON.parse(lockText).packages ?? {}) : {};
if (!lockText) log(`warning: no package-lock.json at ${sha.slice(0, 10)}; installing core's dependencies by their ranges`);
const hoisted = (name) => lock[`node_modules/${name}`]?.version;
const deps = Object.entries(corePkg.dependencies ?? {}).map(([name, range]) => `${name}@${hoisted(name) ?? range}`);
log(`installing ${deps.join(', ')}`);
writeFileSync(join(out, 'package.json'), JSON.stringify({ name: 'ns-core-snapshot', private: true, description: `NativeScript/NativeScript ${sha}: core's dependencies for kit generation` }, null, '\t') + '\n');
run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', '--no-package-lock', ...deps], { cwd: out, stdio: ['ignore', 'ignore', 'inherit'] });
// The packages the kits compile from their TypeScript: kitPackageDir (src/kit/core-source.ts) takes the hoisted copy
// when it holds the entry file, else the first node_modules/<dir>/node_modules/<package> that does, by <dir> name.
const { ios, android } = await import('../packages/compiler/tools/kit/modules.mts');
for (const [pkg, [entry]] of Object.entries({ ...ios.packages, ...android.packages })) {
	if (existsSync(join(out, 'node_modules', pkg, entry))) continue;
	const nested = Object.keys(lock)
		.map((key) => [key, /^node_modules\/([^@./][^/]*)\/node_modules\/(.+)$/.exec(key)])
		.filter(([, m]) => m && m[2] === pkg)
		.map(([key, m]) => ({ dir: m[1], version: lock[key].version }))
		.sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
	const found = nested.find(({ dir, version }) => unpack(`${pkg}@${version}`, join(out, 'node_modules', dir, 'node_modules', pkg), (p) => existsSync(join(p, entry))));
	if (found) log(`${pkg}: compiled from ${pkg}@${found.version} (node_modules/${found.dir}/node_modules), as the publish workflow resolves it`);
	else if (!unpack(`${pkg}@${corePkg.dependencies?.[pkg] ?? 'latest'}`, join(out, 'node_modules', pkg), (p) => existsSync(join(p, entry)))) fail(`no published ${pkg} in reach holds ${entry}, which kit generation compiles`);
}

const marker = { sha, ref, coreVersion, declarationsFrom, created: new Date().toISOString() };
writeFileSync(join(out, MARKER), JSON.stringify(marker, null, '\t') + '\n');
printUsage(marker);
