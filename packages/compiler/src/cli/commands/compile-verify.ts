import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { booleanOption, defineCommand, provideProject, stringOption, type CliLogger, type CliProjectData } from '../contracts.ts';
import { buildCompileArgs, compiledOutputDir, compilerBin, resolveCompilerPackage, runNodeBin } from '../runtime.ts';
import type { VerifyReport } from '../../tools/verify-diagnostics.ts';

function writeOptimizeProfile(appDir: string, platform: 'ios' | 'android', deferInits: string[]): { path: string; previous: string | null } {
	const profilePath = join(appDir, 'platforms', 'compiled', 'ns-compiled.profile.json');
	const previous = existsSync(profilePath) ? readFileSync(profilePath, 'utf8') : null;
	let data: Record<string, any> = {};
	if (previous) {
		try {
			data = JSON.parse(previous);
		} catch {}
	}
	const existing = Array.isArray(data[platform]?.deferInits) ? data[platform].deferInits : [];
	data[platform] = {
		...(typeof data[platform] === 'object' && data[platform] ? data[platform] : {}),
		deferInits: [...new Set([...existing, ...deferInits])],
		updatedAt: new Date().toISOString(),
	};
	mkdirSync(dirname(profilePath), { recursive: true });
	writeFileSync(profilePath, JSON.stringify(data, null, 2) + '\n');
	return { path: profilePath, previous };
}

function findArtifact(dir: string, suffix: string): string | undefined {
	if (!existsSync(dir)) return undefined;
	const match = readdirSync(dir).find((entry) => entry.endsWith(suffix));
	return match ? join(dir, match) : undefined;
}

function findJsIosApp(platformsDir: string): string | undefined {
	const direct = findArtifact(join(platformsDir, 'ios', 'build', 'Release-iphonesimulator'), '.app');
	if (direct) return direct;
	const dd = join(platformsDir, 'ios', 'build', 'DerivedData');
	if (existsSync(dd)) {
		for (const entry of readdirSync(dd)) {
			const hit = findArtifact(join(dd, entry, 'Build', 'Products', 'Release-iphonesimulator'), '.app');
			if (hit) return hit;
		}
	}
	return undefined;
}

const options = {
	steps: stringOption({ hasSensitiveValue: true, description: 'Path to verify.json steps file (defaults to <project>/verify.json if present).' }),
	out: stringOption({ hasSensitiveValue: true, description: 'Output directory for screenshots, heatmaps, and diff/perf report (default: platforms/compiled/verify).' }),
	device: stringOption({ description: 'Target simulator UDID (iOS) or adb device serial (Android).' }),
	jsApp: stringOption({ hasSensitiveValue: true, description: 'Existing JavaScript Release .app/.apk to compare against instead of running `ns build <platform> --release`.' }),
	compiledApp: stringOption({ hasSensitiveValue: true, description: 'Existing compiled Release .app/.apk to compare instead of building a fresh one.' }),
	tolerance: stringOption({ description: 'Maximum differing pixel count per shot (default: 0 unless --max-diff-percent is set).' }),
	maxDiffPercent: stringOption({ description: 'Maximum differing pixel percentage per shot (0..100, e.g. 0.5).' }),
	channelTolerance: stringOption({ description: 'Maximum per-channel RGB delta (0..255) ignored for anti-aliasing noise (default: 0).' }),
	runs: stringOption({ description: 'Number of cold-launch & TTI measurement runs per build (default: 2; 0 skips perf timing).' }),
	maxLaunchMs: stringOption({ description: 'Maximum allowed compiled cold-launch time in milliseconds.' }),
	maxTtiMs: stringOption({ description: 'Maximum allowed compiled time-to-interactive (TTI) in milliseconds.' }),
	maxLaunchRegressionPct: stringOption({ description: 'Maximum allowed compiled cold-launch regression % vs JS baseline (default: 15).' }),
	maxTtiRegressionPct: stringOption({ description: 'Maximum allowed compiled TTI regression % vs JS baseline (default: 15).' }),
	autoOptimize: booleanOption({ description: 'Automatically apply safe compiler startup optimizations (deferring slow non-boot initializers), recompile, re-verify, and roll back if anything regresses.' }),
	keepData: booleanOption({ description: 'Preserve existing app data/Keychain session across JS & compiled installs (skip uninstall).' }),
	noLayoutDiff: booleanOption({ description: 'Skip native layout-tree snapshot & diff capture alongside screenshots.' }),
	explore: stringOption({ description: 'Auto-discover and tap up to N visible controls/cards per screen (e.g. --explore 4) to catch blank screens, crashes, and stuck flows.' }),
	allowCoreMismatch: booleanOption({ description: 'Warn instead of failing when @nativescript/core differs from the kit version.' }),
};

export const compileVerifyCommand = defineCommand({
	name: 'compile|verify',
	description: 'Builds and compares the compiled release against the JavaScript release (pixel diffs, heatmaps, cold launch, TTI, and startup diagnostics).',
	options,
	params: [{ name: 'platform', required: false, description: 'Target platform: ios or android (default: ios).' }],
	providers: [provideProject()],
	canExecute(context) {
		const platform = String(context.params.platform ?? 'ios').toLowerCase();
		if (platform !== 'ios' && platform !== 'android') {
			context.fail(`Unsupported platform '${platform}': expected ios or android.`, { help: false });
		}
		if (platform === 'ios' && process.platform !== 'darwin') {
			context.fail('ns compile verify ios requires macOS and Xcode.', { help: false });
		}
		return true;
	},
	async run(context) {
		const platform = String(context.params.platform ?? 'ios').toLowerCase() as 'ios' | 'android';
		const projectData = context.injector.get<CliProjectData>('projectData');
		const logger = context.injector.get<CliLogger>('logger', { optional: true });
		const compilerPkg = resolveCompilerPackage(projectData.projectDir);
		const artifactSuffix = platform === 'ios' ? '.app' : '.apk';

		let jsApp = context.options.jsApp ? resolve(projectData.projectDir, context.options.jsApp) : undefined;
		if (!jsApp) {
			logger?.info(`Building the JavaScript ${platform} release (ns build ${platform} --release)...`);
			const cliEntry = process.argv[1];
			const code = await runNodeBin(cliEntry, ['build', platform, '--release'], projectData.projectDir);
			if (code !== 0) return context.fail(`JavaScript release build failed (exit code ${code}).`, { help: false });
			const jsDir = platform === 'ios' ? join(projectData.platformsDir, 'ios', 'build', 'Release-iphonesimulator') : join(projectData.platformsDir, 'android', 'app', 'build', 'outputs', 'apk', 'release');
			jsApp = platform === 'ios' ? findJsIosApp(projectData.platformsDir) : findArtifact(jsDir, artifactSuffix);
			if (!jsApp) return context.fail(`No JavaScript ${artifactSuffix} found in ${jsDir}.`, { help: false });
		}

		const buildCompiled = async (): Promise<string | undefined> => {
			logger?.info(`Building the compiled ${platform} release (with startup profiling)...`);
			const outDir = compiledOutputDir(projectData, platform);
			const compileArgs = buildCompileArgs(platform, projectData, { profileStartup: true, allowCoreMismatch: context.options.allowCoreMismatch }, outDir);
			const code = await runNodeBin(compilerBin(compilerPkg, 'ns-compiled'), compileArgs, projectData.projectDir);
			if (code !== 0) {
				context.fail(`Compiled release build failed (exit code ${code}).`, { help: false });
				return undefined;
			}
			const compiledDir = platform === 'ios' ? join(outDir, 'build', 'Build', 'Products', 'Release-iphonesimulator') : join(outDir, 'build', 'outputs', 'apk', 'release');
			const found = findArtifact(compiledDir, artifactSuffix);
			if (!found) {
				context.fail(`No compiled ${artifactSuffix} found in ${compiledDir}.`, { help: false });
				return undefined;
			}
			return found;
		};

		let compiledApp = context.options.compiledApp ? resolve(projectData.projectDir, context.options.compiledApp) : undefined;
		if (!compiledApp) {
			compiledApp = await buildCompiled();
			if (!compiledApp) return;
		}

		const stepsFile = context.options.steps ? resolve(projectData.projectDir, context.options.steps) : join(projectData.projectDir, 'verify.json');
		const verifyOut = context.options.out ? resolve(projectData.projectDir, context.options.out) : join(projectData.platformsDir, 'compiled', 'verify');
		const buildVerifyArgs = (targetCompiled: string, targetOut: string): string[] => {
			const args = ['--platform', platform, '--js', jsApp!, '--compiled', targetCompiled, '--out', targetOut];
			if (existsSync(stepsFile)) args.push('--steps', stepsFile);
			if (context.options.device) args.push('--device', context.options.device);
			if (context.options.tolerance !== undefined) args.push('--tolerance', context.options.tolerance);
			if (context.options.maxDiffPercent !== undefined) args.push('--max-diff-percent', context.options.maxDiffPercent);
			if (context.options.channelTolerance !== undefined) args.push('--channel-tolerance', context.options.channelTolerance);
			if (context.options.runs !== undefined) args.push('--runs', context.options.runs);
			if (context.options.maxLaunchMs !== undefined) args.push('--max-launch-ms', context.options.maxLaunchMs);
			if (context.options.maxTtiMs !== undefined) args.push('--max-tti-ms', context.options.maxTtiMs);
			if (context.options.maxLaunchRegressionPct !== undefined) args.push('--max-launch-regression-pct', context.options.maxLaunchRegressionPct);
			if (context.options.maxTtiRegressionPct !== undefined) args.push('--max-tti-regression-pct', context.options.maxTtiRegressionPct);
			if (context.options.keepData) args.push('--keep-data');
			if (context.options.noLayoutDiff) args.push('--no-layout-diff');
			if (context.options.explore !== undefined) args.push('--explore', String(context.options.explore || '4'));
			return args;
		};

		let exitCode = await runNodeBin(compilerBin(compilerPkg, 'ns-compiled-verify'), buildVerifyArgs(compiledApp, verifyOut), projectData.projectDir);

		// Closed-loop auto-optimize: if --auto-optimize is set and we built the compiled app, apply safe deferred-init candidates, recompile, re-verify, and roll back if anything worsens.
		const reportFile = join(verifyOut, 'report.json');
		if (context.options.autoOptimize && !context.options.compiledApp && existsSync(reportFile)) {
			const before = JSON.parse(readFileSync(reportFile, 'utf8')) as VerifyReport;
			const candidates = before.diagnostics.filter((d) => d.kind === 'compiler-auto' && d.deferCandidate).map((d) => d.deferCandidate!);
			if (candidates.length && (before.performance?.regressed || (before.performance?.compiled.startup?.appInitMs ?? 0) >= 40)) {
				logger?.info(`Auto-optimizing startup by deferring ${candidates.length} slow non-boot initializer(s): ${candidates.join(', ')}`);
				const backup = writeOptimizeProfile(projectData.projectDir, platform, candidates);
				const optCompiled = await buildCompiled();
				if (optCompiled) {
					const optOut = join(verifyOut, 'optimized');
					const optExit = await runNodeBin(compilerBin(compilerPkg, 'ns-compiled-verify'), buildVerifyArgs(optCompiled, optOut), projectData.projectDir);
					const optReportFile = join(optOut, 'report.json');
					const after = existsSync(optReportFile) ? (JSON.parse(readFileSync(optReportFile, 'utf8')) as VerifyReport) : undefined;
					const beforeDiffSum = before.shots.reduce((acc, s) => acc + s.differ, 0);
					const afterDiffSum = after ? after.shots.reduce((acc, s) => acc + s.differ, 0) : Infinity;
					const beforeLaunch = before.performance?.compiled.coldLaunchMs ?? 0;
					const afterLaunch = after?.performance?.compiled.coldLaunchMs ?? Infinity;
					const beforeTti = before.performance?.compiled.ttiMs ?? 0;
					const afterTti = after?.performance?.compiled.ttiMs ?? Infinity;
					const improved = !!after && after.crashes.length === 0 && afterDiffSum <= beforeDiffSum && (afterLaunch < beforeLaunch || afterTti < beforeTti);

					if (improved && after) {
						after.autoOptimize = { applied: true, rolledBack: false, deferredInits: candidates, beforeLaunchMs: beforeLaunch, afterLaunchMs: afterLaunch, beforeTtiMs: beforeTti, afterTtiMs: afterTti };
						writeFileSync(reportFile, JSON.stringify(after, null, 2) + '\n');
						logger?.info(`Auto-optimize kept (${backup.path}): launch ${beforeLaunch}ms -> ${afterLaunch}ms, TTI ${beforeTti}ms -> ${afterTti}ms`);
						exitCode = optExit;
					} else {
						if (backup.previous === null) rmSync(backup.path, { force: true });
						else writeFileSync(backup.path, backup.previous);
						before.autoOptimize = { applied: false, rolledBack: true, deferredInits: candidates, beforeLaunchMs: beforeLaunch, afterLaunchMs: afterLaunch, beforeTtiMs: beforeTti, afterTtiMs: afterTti };
						writeFileSync(reportFile, JSON.stringify(before, null, 2) + '\n');
						logger?.warn('Auto-optimize rolled back because the optimized build did not improve launch/TTI cleanly without visual/runtime regressions.');
					}
				}
			}
		}

		if (exitCode !== 0) {
			context.fail(`Verification failed (visual diff, crash, or launch/TTI regression): see ${verifyOut}`, { help: false });
		}
	},
});

export default compileVerifyCommand;
