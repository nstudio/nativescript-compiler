#!/usr/bin/env node
// Local publish script for @nstudio/nativescript-compiler-effect-ui.
// Builds compiler declaration types + the Effect UI adapter, verifies the packed tarball,
// and publishes @nstudio/nativescript-compiler-effect-ui to npm (or previews with --dry-run).
//
// Usage:
//   npm run publish:effect-ui -- [--version <ver>] [--tag <alpha|next|latest>]
//                                [--otp <6-digit-code>] [--dry-run]
//
// Examples:
//   # Build, pack, and verify tarball contents without publishing:
//   npm run publish:effect-ui -- --dry-run
//
//   # Sync package version + peerDependency to 9.2.0-alpha.20 and publish under @alpha:
//   npm run publish:effect-ui -- --version 9.2.0-alpha.20 --tag alpha
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pkgDir = join(root, 'packages', 'effect-ui');
const pkgPath = join(pkgDir, 'package.json');
const compilerPkgPath = join(root, 'packages', 'compiler', 'package.json');
const args = process.argv.slice(2);

if (args.includes('--help') || args.includes('-h')) {
  console.log(`Usage: npm run publish:effect-ui -- [options]

Options:
  --version <ver>     Set @nstudio/nativescript-compiler-effect-ui version and peerDependency to <ver>
  --tag <dist-tag>    npm dist-tag (default: alpha)
  --otp <code>        Optional npm 2FA one-time password
  --dry-run           Build, pack, and inspect tarball contents without running npm publish
`);
  process.exit(0);
}

const opt = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : fallback;
};

const tag = opt('--tag', 'alpha');
const versionArg = opt('--version', undefined);
const otp = opt('--otp', undefined);
const dryRun = args.includes('--dry-run');

function run(cmd, cmdArgs, options = {}) {
  console.log(`\n$ ${cmd} ${cmdArgs.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', cwd: root, ...options });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

function capture(cmd, cmdArgs, options = {}) {
  return spawnSync(cmd, cmdArgs, { encoding: 'utf8', cwd: root, ...options });
}

// 1. Check npm login (unless dry-run)
if (!dryRun) {
  const who = capture('npm', ['whoami']);
  if (who.status !== 0) {
    console.error('Not logged in to npm. Run `npm login` first, then re-run this script.');
    process.exit(1);
  }
  console.log(`npm user: ${who.stdout.trim()}`);
}

// 2. Sync version if requested, and verify lockstep with @nstudio/nativescript-compiler
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const compilerPkg = JSON.parse(readFileSync(compilerPkgPath, 'utf8'));

if (versionArg) {
  pkg.version = versionArg;
  if (pkg.peerDependencies?.['@nstudio/nativescript-compiler']) {
    pkg.peerDependencies['@nstudio/nativescript-compiler'] = versionArg;
  }
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  console.log(`Updated ${pkg.name} to ${pkg.version} (peer @nstudio/nativescript-compiler@${versionArg})`);
} else if (pkg.peerDependencies?.['@nstudio/nativescript-compiler'] !== compilerPkg.version) {
  console.warn(
    `warning: ${pkg.name}@${pkg.version} expects @nstudio/nativescript-compiler@${pkg.peerDependencies?.['@nstudio/nativescript-compiler']}, while workspace compiler is ${compilerPkg.version}. Pass --version <ver> or run \`npm run version:sync -- <ver>\` to align.`,
  );
}

const version = pkg.version;
console.log(`\nTarget package: ${pkg.name}@${version} (dist-tag: ${tag})`);

// 3. Build compiler adapter-api types + typecheck & build @nstudio/nativescript-compiler-effect-ui
run('node', ['packages/compiler/bin/build-dist.mjs', '--types']);
run('npm', ['run', 'build', '--workspace=@nstudio/nativescript-compiler-effect-ui']);

const distEntry = join(pkgDir, 'dist', 'index.js');
if (!existsSync(distEntry)) {
  console.error(`Build did not produce ${distEntry}`);
  process.exit(1);
}

// 4. Pack into a clean temporary directory and inspect tarball contents
const packDir = mkdtempSync(join(tmpdir(), 'nstudio-effect-ui-publish-'));
try {
  run('npm', ['pack', '--pack-destination', packDir], { cwd: pkgDir });
  const tgz = join(packDir, `${pkg.name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`);
  if (!existsSync(tgz)) {
    console.error(`Missing packed tarball: ${tgz}`);
    process.exit(1);
  }
  const kb = (statSync(tgz).size / 1024).toFixed(1);
  const sha1 = createHash('sha1').update(readFileSync(tgz)).digest('hex');
  console.log(`\nPacked tarball:\n  - ${pkg.name}@${version} (${kb} KB, sha1 ${sha1})\n  - ${tgz}`);

  const list = capture('tar', ['-tzf', tgz]);
  if (list.status === 0) {
    console.log('\nTarball contents:');
    for (const line of list.stdout.trim().split('\n')) console.log(`  ${line}`);
  }

  // 5. Publish (or print dry-run command)
  const publishFlags = ['--access', 'public', '--tag', tag, ...(otp ? ['--otp', otp] : [])];
  if (dryRun) {
    console.log(`\n[dry-run] Would run:\n  npm publish ${tgz} ${publishFlags.join(' ')}`);
    console.log('\nDry run complete — nothing was published.');
  } else {
    console.log(`\nPublishing ${pkg.name}@${version} (${tag})...`);
    run('npm', ['publish', tgz, ...publishFlags]);
    console.log(`
Published ${pkg.name}@${version} under @${tag}!
Next step — configure npm Trusted Publishing (OIDC) on npmjs.com for future automated releases:
  Package Settings -> Trusted Publisher -> GitHub Actions:
    Organization or user: nstudio
    Repository:           nativescript-compiler
    Workflow filename:    publish.yml
    Environment name:     npm-publish
`);
  }
} finally {
  rmSync(packDir, { recursive: true, force: true });
}
