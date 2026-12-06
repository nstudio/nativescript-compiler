// ns-compiled-verify: a compiled release and its JavaScript release run the same way on one simulator/emulator and compared:
//   - pixel-to-pixel visual diff (channel tolerance, percentage, connected-component regions, diff heatmaps & side-by-side PNGs)
//   - cold launch and time-to-interactive (TTI) telemetry + per-module startup breakdown
//   - crash detection + actionable compiler/user-code diagnostics
//   ns-compiled-verify --js <JS .app|.apk> --compiled <compiled .app|.apk> [--platform ios|android] [--steps verify.json]
//                      [--out <dir>] [--device <udid|serial>] [--tolerance <pixels>] [--max-diff-percent <pct>]
//                      [--channel-tolerance <0..255>] [--runs <n>] [--max-launch-ms <ms>] [--max-tti-ms <ms>]
//                      [--max-launch-regression-pct <pct>] [--max-tti-regression-pct <pct>]
//
// Steps (verify.json), as points on the device's screen:
//   { "screens": [{ "name": "home", "steps": [["shot", "start"], ["tap", 200, 400], ["wait", 1], ["type", "Ada"], ["shot", "typed"]] }] }
// Each screen launches the app afresh. Without steps: one screen, a shot once it settles.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { xcodegen } from '../targets/ios/xcodegen.ts';
import { compareVersions } from '../program/order.ts';
import { analyzeBlankScreen, compareAndRenderDiff, compareDecodedPng, comparePng, decodePng, encodePng, type BlankScreenAnalysis, type CompareOptions, type DecodedPng, type DiffRegion, type PngDiffResult } from './verify-image.ts';
import { comparePerformance, diagnoseVerifyResults, diffRuntimeFaults, formatVerifySummary, median, parseRuntimeFaults, parseStartupLogs, writeOptimizeProfile, type BlankScreenInfo, type LaunchMetrics, type LaunchRunSample, type PerfComparison, type PerfThresholds, type RuntimeFault, type ShotReport, type StartupProfile, type StuckTransition, type VerifyDiagnostic, type VerifyReport } from './verify-diagnostics.ts';
import { diffLayoutTrees, discoverExploreTargets, findNodeByLabel, normalizeLayoutNode, parseAndroidUiAutomatorXml, type ExploreTarget, type LayoutDelta, type LayoutDiffOptions, type LayoutDiffSummary, type LayoutFrame, type LayoutNode } from './verify-layout.ts';

export { analyzeBlankScreen, compareAndRenderDiff, compareDecodedPng, comparePng, decodePng, encodePng, comparePerformance, diagnoseVerifyResults, diffRuntimeFaults, formatVerifySummary, median, parseRuntimeFaults, parseStartupLogs, writeOptimizeProfile, diffLayoutTrees, discoverExploreTargets, findNodeByLabel, normalizeLayoutNode, parseAndroidUiAutomatorXml };
export type { BlankScreenAnalysis, BlankScreenInfo, CompareOptions, DecodedPng, DiffRegion, ExploreTarget, PngDiffResult, LaunchMetrics, LaunchRunSample, PerfComparison, PerfThresholds, RuntimeFault, ShotReport, StartupProfile, StuckTransition, VerifyDiagnostic, VerifyReport, LayoutDelta, LayoutDiffOptions, LayoutDiffSummary, LayoutFrame, LayoutNode };

type Step = [string, ...(string | number)[]];
interface Screen {
	name: string;
	steps: Step[];
}

export interface VerifyOptions {
	js: string;
	compiled: string;
	platform?: 'ios' | 'android';
	steps?: string;
	out: string;
	device?: string;
	/** Max differing pixel count per shot (default 0 when maxDiffPercent is unset). */
	tolerance: number;
	/** Max differing pixel percentage per shot (0..100). Overrides pixel tolerance when provided. */
	maxDiffPercent?: number;
	/** Max per-channel RGB delta (0..255) ignored as anti-aliasing/subpixel noise (default 0). */
	channelTolerance?: number;
	/** Number of cold-launch + TTI benchmark runs per build (default 2, 0 to skip perf runs). */
	runs?: number;
	/** Optional launch/TTI budgets and regression thresholds. */
	perf?: PerfThresholds;
	/** Preserve existing app data/Keychain session across JS & compiled installs (skip uninstall). */
	keepData?: boolean;
	/** Capture & diff native layout trees alongside each screenshot (default true). */
	layoutDiff?: boolean;
	/** Auto-discover and probe up to N interactive elements per screen on both JS and Compiled builds. */
	explore?: number;
	/** When true, returns the structured report without exiting non-zero on perf/visual failure alone. */
	returnReport?: boolean;
}

const simctl = (...args: string[]) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (s: number) => new Promise((done) => setTimeout(done, s * 1000));

function adbBin(): string {
	const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(homedir(), 'Library', 'Android', 'sdk');
	const candidate = join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
	return existsSync(candidate) ? candidate : 'adb';
}

const adbTimed = (serial: string, timeout: number, ...args: string[]) => execFileSync(adbBin(), ['-s', serial, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout });
const adb = (serial: string, ...args: string[]) => adbTimed(serial, 60_000, ...args);
const adbRaw = (serial: string, ...args: string[]) => execFileSync(adbBin(), ['-s', serial, ...args], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });

/** The newest iOS simulator runtime and an iPhone it runs, as a device made for this run. */
function makeDevice(): string {
	const runtimes = JSON.parse(simctl('list', 'runtimes', '-j')).runtimes.filter((r: any) => r.platform === 'iOS' && r.isAvailable);
	const runtime = runtimes.sort((a: any, b: any) => compareVersions(a.version, b.version)).pop();
	const phone = runtime?.supportedDeviceTypes.filter((d: any) => d.productFamily === 'iPhone').pop();
	if (!runtime || !phone) throw new Error('no iOS simulator runtime with an iPhone is installed');
	return simctl('create', 'ns-compiled-verify', phone.identifier, runtime.identifier).trim();
}

function findAndroidDevice(): string {
	const list = execFileSync(adbBin(), ['devices'], { encoding: 'utf8' });
	const line = list
		.split(/\r?\n/)
		.slice(1)
		.find((l) => /\tdevice\b/.test(l));
	if (!line) throw new Error('no running Android device or emulator found (start an emulator or pass --device <serial>)');
	return line.split('\t')[0].trim();
}

/** XCUITest serving taps and typing on the simulator, built once per version of its sources into the cache. */
class UIDriver {
	private dir = '';
	private n = 0;
	private child: ChildProcess | null = null;
	private udid: string;
	constructor(udid: string) {
		this.udid = udid;
	}

	private xctestrun(): string {
		const project = fileURLToPath(new URL('../../verify/ui-driver', import.meta.url));
		const sources = ['project.yml', 'Host/App.swift', 'Tests/Driver.swift'].map((f) => readFileSync(join(project, f)));
		const cache = join(process.env.XDG_CACHE_HOME ?? join(homedir(), 'Library', 'Caches'), 'nativescript', 'ui-driver', createHash('sha256').update(Buffer.concat(sources)).digest('hex').slice(0, 12));
		const products = join(cache, 'build', 'Build', 'Products');
		const built = () =>
			existsSync(products)
				? readdirSync(products)
						.sort()
						.find((f) => f.endsWith('.xctestrun'))
				: undefined;
		if (!built()) {
			mkdirSync(cache, { recursive: true });
			execFileSync(xcodegen(), ['generate', '--quiet', '--spec', join(project, 'project.yml'), '--project', cache], { stdio: 'inherit' });
			execFileSync('xcodebuild', ['build-for-testing', '-project', join(cache, 'UIDriver.xcodeproj'), '-scheme', 'UIDriverTests', '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', join(cache, 'build'), '-quiet'], { stdio: 'inherit' });
		}
		return join(products, built()!);
	}

	async start(): Promise<void> {
		this.dir = join(process.env.TMPDIR ?? '/tmp', `ns-ui-driver-${this.udid}`);
		rmSync(this.dir, { recursive: true, force: true });
		mkdirSync(this.dir, { recursive: true });
		const child = (this.child = spawn('xcodebuild', ['test-without-building', '-xctestrun', this.xctestrun(), '-destination', `id=${this.udid}`, '-only-testing:UIDriverTests/Driver/testServe'], { env: { ...process.env, TEST_RUNNER_DRIVER_DIR: this.dir }, stdio: 'ignore', detached: true }));
		child.unref();
		for (let waited = 0; !existsSync(join(this.dir, 'ready')); waited += 0.3) {
			if (child.exitCode !== null || waited > 180) throw new Error(`the UI driver did not start on ${this.udid}`);
			await sleep(0.3);
		}
	}

	async send(command: Record<string, unknown>, timeout = 30): Promise<void> {
		const id = `${process.pid}-${String(++this.n).padStart(6, '0')}`;
		const tmp = join(this.dir, `.cmd-${id}`);
		writeFileSync(tmp, JSON.stringify(command));
		renameSync(tmp, join(this.dir, `cmd-${id}.json`));
		const done = join(this.dir, `done-${id}`);
		for (let waited = 0; !existsSync(done); waited += 0.02) {
			if (waited > timeout) throw new Error(`the UI driver did not answer ${JSON.stringify(command)}`);
			await sleep(0.02);
		}
		const result = readFileSync(done, 'utf8');
		rmSync(done);
		if (result !== 'ok') throw new Error(`${JSON.stringify(command)}: ${result}`);
	}

	/** A command, retried once on a new driver when it goes unanswered: XCUITest can wait on an app's idle state indefinitely. */
	async run(command: Record<string, unknown>): Promise<void> {
		try {
			await this.send(command);
		} catch (e) {
			if (!String(e).includes('did not answer')) throw e;
			this.kill();
			await this.start();
			await this.send(command);
		}
	}

	async stop(): Promise<void> {
		const answered =
			this.dir &&
			existsSync(join(this.dir, 'ready')) &&
			(await this.send({ op: 'stop' }, 10).then(
				() => true,
				() => false,
			));
		if (!answered) this.kill();
	}

	/** Ends a driver that no longer answers: its xcodebuild and the runner it left on the device, which would otherwise hold the device. */
	private kill(): void {
		if (this.child?.pid && this.child.exitCode === null)
			try {
				process.kill(-this.child.pid, 'SIGKILL');
			} catch {}
		this.child = null;
		try {
			simctl('terminate', this.udid, 'org.nativescript.uidriver.UIDriverTests.xctrunner');
		} catch {}
	}
}

/** Whether the iOS app is still running on the simulator. */
function runningIos(udid: string, bundle: string): boolean {
	return simctl('spawn', udid, 'launchctl', 'list').includes(`UIKitApplication:${bundle}`);
}

/** Whether two consecutive frames are perceptually settled (allowing subtle localized ambient animations like gradient shimmers or cursors). */
function frameSettled(prev: DecodedPng, now: DecodedPng, ignoreTopFraction: number): boolean {
	const { result } = compareDecodedPng(prev, now, { channelTolerance: 4, ignoreTopFraction, ignoreBottomFraction: 0.02 });
	return result.diffPercent <= 0.15 || (result.diffPercent <= 6 && result.maxChannelDelta <= 28);
}

/** A screenshot once the screen stops changing (an animation finished), or after a few tries. */
async function settledShotIos(udid: string, file: string, maxTries = 8, intervalSec = 0.35): Promise<number> {
	const started = Date.now();
	let previous: Buffer | null = null;
	let previousImg: DecodedPng | null = null;
	for (let tries = 0; tries < maxTries; tries++) {
		simctl('io', udid, 'screenshot', file);
		const now = readFileSync(file);
		if (previous && now.equals(previous)) return Date.now() - started;
		const img = decodePng(file);
		if (previousImg && frameSettled(previousImg, img, 0.06)) return Date.now() - started;
		previous = now;
		previousImg = img;
		await sleep(intervalSec);
	}
	return Date.now() - started;
}

/** Captures an Android emulator screenshot to `file` via `adb exec-out screencap -p`. */
function screenshotAndroid(serial: string, file: string): Buffer {
	const buf = adbRaw(serial, 'exec-out', 'screencap', '-p');
	writeFileSync(file, buf);
	return buf;
}

async function settledShotAndroid(serial: string, file: string, maxTries = 8, intervalSec = 0.35): Promise<number> {
	const started = Date.now();
	let previous: Buffer | null = null;
	let previousImg: DecodedPng | null = null;
	for (let tries = 0; tries < maxTries; tries++) {
		const now = screenshotAndroid(serial, file);
		if (previous && now.equals(previous)) return Date.now() - started;
		const img = decodePng(file);
		if (previousImg && frameSettled(previousImg, img, 0.04)) return Date.now() - started;
		previous = now;
		previousImg = img;
		await sleep(intervalSec);
	}
	return Date.now() - started;
}

const bundleId = (app: string) => execFileSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(app, 'Info.plist')], { encoding: 'utf8' }).trim();
const executableName = (app: string) => execFileSync('plutil', ['-extract', 'CFBundleExecutable', 'raw', join(app, 'Info.plist')], { encoding: 'utf8' }).trim();

/** Reads the Android package ID from an APK using `aapt2` (from Android build-tools) or `apkanalyzer`, falling back to `dumpsys` after install. */
function apkPackageId(apk: string): string | null {
	const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(homedir(), 'Library', 'Android', 'sdk');
	const bt = join(sdk, 'build-tools');
	if (existsSync(bt)) {
		const versions = readdirSync(bt).sort(compareVersions).reverse();
		for (const v of versions) {
			const aapt2 = join(bt, v, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');
			if (existsSync(aapt2)) {
				try {
					const out = execFileSync(aapt2, ['dump', 'badging', apk], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
					const m = /package:\s+name='([^']+)'/.exec(out);
					if (m) return m[1];
				} catch {}
			}
		}
	}
	return null;
}

/** Measures cold launch (first real content frame past splash) and TTI (settled screen) on iOS Simulator, plus parses `NS_VERIFY_STARTUP` logs. */
async function measureIosLaunch(udid: string, app: string, runs: number, out: string, label: string): Promise<LaunchMetrics> {
	const bundle = bundleId(app);
	const exec = executableName(app);
	const samples: LaunchRunSample[] = [];
	let startup: StartupProfile | undefined;
	const probeFile = join(out, `.probe-${label}.png`);
	const preFile = join(out, `.pre-${label}.png`);

	for (let r = 0; r < runs; r++) {
		try {
			simctl('terminate', udid, bundle);
		} catch {}
		await sleep(0.5);
		simctl('io', udid, 'screenshot', preFile);
		const baselineBuf = readFileSync(preFile);
		const baselineImg = decodePng(preFile);

		const t0 = Date.now();
		simctl('launch', udid, bundle);

		let firstPaintMs = 0;
		let contentFrameMs = 0;
		let splashImg: DecodedPng | null = null;
		let prevBuf: Buffer | null = null;
		let prevImg: DecodedPng | null = null;
		let stableCount = 0;
		let ttiMs = 0;
		for (let i = 0; i < 30; i++) {
			simctl('io', udid, 'screenshot', probeFile);
			const nowBuf = readFileSync(probeFile);
			const elapsed = Date.now() - t0;
			const nowImg = decodePng(probeFile);
			if (!firstPaintMs && !nowBuf.equals(baselineBuf)) {
				const dBase = compareDecodedPng(baselineImg, nowImg, { channelTolerance: 4, ignoreTopFraction: 0.06, ignoreBottomFraction: 0.02 }).result;
				if (dBase.diffPercent > 1) {
					firstPaintMs = elapsed;
					splashImg = nowImg;
				}
			} else if (splashImg && !contentFrameMs) {
				// Detect transition from static LaunchScreen storyboard to the app's first rendered content frame.
				const dSplash = compareDecodedPng(splashImg, nowImg, { channelTolerance: 4, ignoreTopFraction: 0.06, ignoreBottomFraction: 0.02 }).result;
				if (dSplash.diffPercent > 3) contentFrameMs = elapsed;
			}
			if (firstPaintMs) {
				const same = (!!prevBuf && nowBuf.equals(prevBuf)) || (!!prevImg && frameSettled(prevImg, nowImg, 0.06));
				if (same) {
					// If we already left the splash screen (or waited >= 2s with no splash change), count as settled.
					if (contentFrameMs || elapsed >= 2000) {
						stableCount++;
						if (stableCount >= 2) {
							ttiMs = elapsed;
							break;
						}
					}
				} else {
					stableCount = 0;
				}
			}
			prevBuf = nowBuf;
			prevImg = nowImg;
			await sleep(0.15);
		}
		const coldLaunchMs = contentFrameMs || firstPaintMs || Date.now() - t0;
		if (!ttiMs) ttiMs = Date.now() - t0;

		samples.push({ coldLaunchMs: Math.round(coldLaunchMs), ttiMs: Math.round(Math.max(coldLaunchMs, ttiMs)) });
	}
	rmSync(probeFile, { force: true });
	rmSync(preFile, { force: true });
	try {
		simctl('terminate', udid, bundle);
	} catch {}
	await sleep(0.35);
	try {
		const windowSec = Math.max(45, runs * 20);
		const logOut = simctl('spawn', udid, 'log', 'show', '--last', `${windowSec}s`, '--predicate', `process == "${exec}" AND eventMessage CONTAINS "NS_VERIFY_"`, '--style', 'compact');
		const parsed = parseStartupLogs(logOut);
		if (parsed) startup = parsed;
	} catch {}
	return {
		coldLaunchMs: median(samples.map((s) => s.coldLaunchMs)),
		ttiMs: median(samples.map((s) => s.ttiMs)),
		runs: samples,
		...(startup ? { startup } : {}),
	};
}

/** Measures cold launch (`am start -W` `TotalTime`) and TTI (settled screen) on Android, plus parses `NS_VERIFY_STARTUP` logcat. */
async function measureAndroidLaunch(serial: string, pkg: string, activity: string, runs: number, out: string, label: string): Promise<LaunchMetrics> {
	const samples: LaunchRunSample[] = [];
	let startup: StartupProfile | undefined;
	const probeFile = join(out, `.probe-${label}.png`);

	for (let r = 0; r < runs; r++) {
		try {
			adb(serial, 'shell', 'am', 'force-stop', pkg);
		} catch {}
		try {
			adb(serial, 'shell', 'input', 'keyevent', 'KEYCODE_HOME');
		} catch {}
		await sleep(0.5);
		try {
			adb(serial, 'logcat', '-c');
		} catch {}

		const t0 = Date.now();
		const startOut = adb(serial, 'shell', 'am', 'start', '-W', '-n', activity);
		const totalMatch = /TotalTime:\s*(\d+)/.exec(startOut);
		const amLaunchMs = totalMatch ? Number(totalMatch[1]) : Date.now() - t0;

		let prevBuf: Buffer | null = null;
		let prevImg: DecodedPng | null = null;
		let stableCount = 0;
		let ttiMs = 0;
		for (let i = 0; i < 25; i++) {
			const now = screenshotAndroid(serial, probeFile);
			const elapsed = Date.now() - t0;
			const nowImg = decodePng(probeFile);
			if ((prevBuf && now.equals(prevBuf)) || (prevImg && frameSettled(prevImg, nowImg, 0.04))) {
				stableCount++;
				if (stableCount >= 2) {
					ttiMs = elapsed;
					break;
				}
			} else {
				stableCount = 0;
			}
			prevBuf = now;
			prevImg = nowImg;
			await sleep(0.2);
		}
		if (!ttiMs) ttiMs = Date.now() - t0;

		try {
			const logOut = adb(serial, 'logcat', '-d', '-s', 'NSVerify:I');
			const parsed = parseStartupLogs(logOut);
			if (parsed) startup = parsed;
		} catch {}

		samples.push({ coldLaunchMs: Math.round(amLaunchMs), ttiMs: Math.round(Math.max(amLaunchMs, ttiMs)) });
	}
	rmSync(probeFile, { force: true });
	try {
		adb(serial, 'shell', 'am', 'force-stop', pkg);
	} catch {}
	return {
		coldLaunchMs: median(samples.map((s) => s.coldLaunchMs)),
		ttiMs: median(samples.map((s) => s.ttiMs)),
		runs: samples,
		...(startup ? { startup } : {}),
	};
}

/** Extracts exception type + top stack frames from the newest macOS Simulator `.ips` crash report for `execName`. */
function latestIosCrashSummary(execName: string, sinceMs: number): string | null {
	try {
		const dir = join(homedir(), 'Library', 'Logs', 'DiagnosticReports');
		if (!existsSync(dir)) return null;
		const prefix = `${execName}-`;
		const matches = readdirSync(dir)
			.filter((f) => f.startsWith(prefix) && f.endsWith('.ips'))
			.map((f) => ({ file: join(dir, f), mtime: statSync(join(dir, f)).mtimeMs }))
			.filter((e) => e.mtime >= sinceMs - 3000)
			.sort((a, b) => b.mtime - a.mtime);
		if (!matches.length) return null;
		const text = readFileSync(matches[0].file, 'utf8');
		const nl = text.indexOf('\n');
		if (nl < 0) return null;
		const data = JSON.parse(text.slice(nl + 1));
		const exc = data.exception?.type ? `${data.exception.type}${data.exception.signal ? `/${data.exception.signal}` : ''}` : 'crash';
		const faultIdx = Number(data.faultingThread ?? 0);
		const frames: any[] = data.threads?.[faultIdx]?.frames ?? [];
		const top = frames
			.slice(0, 4)
			.map((fr) => {
				const sym = String(fr.symbol ?? '').trim();
				const loc = fr.sourceFile ? ` (${fr.sourceFile}${fr.sourceLine ? `:${fr.sourceLine}` : ''})` : '';
				return sym ? `${sym}${loc}` : '';
			})
			.filter(Boolean)
			.join(' <- ');
		return top ? `${exc}: ${top}` : exc;
	} catch {
		return null;
	}
}

/** Extracts top FATAL EXCEPTION lines from Android logcat output. */
function latestAndroidCrashSummary(logText: string): string | null {
	const lines = logText.split(/\r?\n/);
	const idx = lines.findIndex((l) => /FATAL EXCEPTION|AndroidRuntime.*Exception/i.test(l));
	if (idx < 0) return null;
	return lines
		.slice(idx, idx + 4)
		.map((l) => l.replace(/^.*AndroidRuntime:\s*/, '').trim())
		.filter(Boolean)
		.join(' | ')
		.slice(0, 260);
}

const INTERACTIVE_OPS = new Set(['tap', 'taps', 'tapLabel', 'swipe', 'drag', 'type', 'openurl']);

async function runIos(
	udid: string,
	driver: UIDriver,
	app: string,
	label: string,
	screens: Screen[],
	out: string,
	other: string,
	perfRuns: number,
	keepData: boolean,
	captureLayout: boolean,
	skipInstall = false,
): Promise<{ crashes: string[]; faults: RuntimeFault[]; metrics?: LaunchMetrics }> {
	const bundle = bundleId(app);
	const exec = executableName(app);
	if (!skipInstall) {
		// A build installed over another of the same id keeps the other's files (desirable with --keep-data for authenticated sessions).
		if (!keepData) {
			try {
				simctl('uninstall', udid, bundle);
			} catch {}
		}
		simctl('install', udid, app);
	}

	const metrics = perfRuns > 0 ? await measureIosLaunch(udid, app, perfRuns, out, label) : undefined;

	const crashes: string[] = [];
	const faults: RuntimeFault[] = [];
	for (const screen of screens) {
		const screenStarted = Date.now();
		const stdoutFile = join(out, `.${label}-${screen.name}.stdout.log`);
		const stderrFile = join(out, `.${label}-${screen.name}.stderr.log`);
		rmSync(stdoutFile, { force: true });
		rmSync(stderrFile, { force: true });
		// An app launched over another in front shows a back link to it in the status bar.
		for (const b of [bundle, other])
			try {
				simctl('terminate', udid, b);
			} catch {}
		const launchArgs = ['launch', `--stdout=${stdoutFile}`, `--stderr=${stderrFile}`, udid, bundle];
		try {
			simctl(...launchArgs);
		} catch {
			try {
				simctl('boot', udid);
			} catch {}
			simctl('bootstatus', udid, '-b');
			simctl(...launchArgs);
		}
		await sleep(2);
		let crashedInScreen = false;
		for (const [op, ...args] of screen.steps) {
			const stepStarted = Date.now();
			if (op === 'shot') {
				await settledShotIos(udid, join(out, `${label}-${screen.name}-${args[0]}.png`));
				if (captureLayout) {
					try {
						await driver.run({ op: 'tree', app: bundle, out: join(out, `${label}-${screen.name}-${args[0]}.layout.json`) });
					} catch {}
				}
			} else if (op === 'wait') await sleep(Number(args[0]));
			else if (op === 'tap') await driver.run({ op: 'tap', x: args[0], y: args[1], duration: args[2] ?? 0 });
			else if (op === 'taps') await driver.run({ op: 'taps', x: args[0], y: args[1], count: args[2] ?? 2 });
			else if (op === 'tapLabel') {
				const query = String(args[0] ?? '');
				const tmpTree = join(out, `.tap-tree-${label}.json`);
				let hit: ExploreTarget | null = null;
				try {
					await driver.run({ op: 'tree', app: bundle, out: tmpTree });
					if (existsSync(tmpTree)) {
						hit = findNodeByLabel(normalizeLayoutNode(JSON.parse(readFileSync(tmpTree, 'utf8'))), query);
					}
				} catch {}
				rmSync(tmpTree, { force: true });
				if (!hit) {
					faults.push({ category: 'native-error', severity: 'critical', screen: screen.name, message: `tapLabel("${query}") could not find a matching visible element`, count: 1 });
				} else {
					await driver.run({ op: 'tap', x: hit.x, y: hit.y, duration: 0 });
				}
			} else if (op === 'swipe') await driver.run({ op: 'swipe', x: args[0], y: args[1], toX: args[2], toY: args[3] });
			else if (op === 'drag') await driver.run({ op: 'drag', x: args[0], y: args[1], toX: args[2], toY: args[3], duration: args[4] ?? 0.5 });
			else if (op === 'type') await driver.run({ op: 'type', app: bundle, text: String(args[0]) });
			else if (op === 'openurl') simctl('openurl', udid, String(args[0]));
			else throw new Error(`${screen.name}: unknown step ${op}`);

			if (INTERACTIVE_OPS.has(op)) {
				await sleep(0.25);
				if (!runningIos(udid, bundle)) {
					await sleep(0.6);
					const summary = latestIosCrashSummary(exec, stepStarted);
					crashes.push(`${label} crashed during ${screen.name} after ${op}(${args.join(', ')})${summary ? ` — ${summary}` : ''}`);
					crashedInScreen = true;
					break;
				}
			}
		}
		if (!crashedInScreen && !runningIos(udid, bundle)) {
			await sleep(0.5);
			const summary = latestIosCrashSummary(exec, screenStarted);
			crashes.push(`${label} stopped running during ${screen.name}${summary ? ` — ${summary}` : ''}`);
		}
		let combinedLogs = '';
		try {
			const elapsedSec = Math.max(5, Math.ceil((Date.now() - screenStarted) / 1000) + 2);
			combinedLogs += simctl('spawn', udid, 'log', 'show', '--last', `${elapsedSec}s`, '--predicate', `process == "${exec}"`, '--style', 'compact');
		} catch {}
		for (const f of [stdoutFile, stderrFile]) {
			if (existsSync(f)) {
				try {
					combinedLogs += '\n' + readFileSync(f, 'utf8');
				} catch {}
				rmSync(f, { force: true });
			}
		}
		if (combinedLogs) faults.push(...parseRuntimeFaults(combinedLogs, screen.name));
	}
	try {
		simctl('terminate', udid, bundle);
	} catch {}
	return { crashes, faults, metrics };
}

function setAndroidDemoMode(serial: string, enable: boolean): void {
	try {
		if (enable) {
			adb(serial, 'shell', 'settings', 'put', 'global', 'sysui_demo_allowed', '1');
			adb(serial, 'shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'enter');
			adb(serial, 'shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'clock', '-e', 'hhmm', '0941');
			adb(serial, 'shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'battery', '-e', 'level', '100', '-e', 'plugged', 'false');
			adb(serial, 'shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'network', '-e', 'wifi', 'show', '-e', 'level', '4', '-e', 'mobile', 'show', '-e', 'datatype', 'none', '-e', 'level', '4');
			adb(serial, 'shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'notifications', '-e', 'visible', 'false');
		} else {
			adb(serial, 'shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'exit');
		}
	} catch {}
}

function androidRunning(serial: string, pkg: string): boolean {
	try {
		return adb(serial, 'shell', 'pidof', pkg).trim().length > 0;
	} catch {
		return false;
	}
}

function dumpAndroidTree(serial: string): LayoutNode | null {
	try {
		adbTimed(serial, 5_000, 'shell', 'rm', '-f', '/sdcard/ns-verify-tree.xml');
		adbTimed(serial, 10_000, 'shell', 'uiautomator', 'dump', '--compressed', '/sdcard/ns-verify-tree.xml');
		const xml = adbTimed(serial, 10_000, 'exec-out', 'cat', '/sdcard/ns-verify-tree.xml');
		return xml.includes('<hierarchy') ? parseAndroidUiAutomatorXml(xml) : null;
	} catch {
		return null;
	}
}

async function runAndroid(
	serial: string,
	apk: string,
	label: string,
	screens: Screen[],
	out: string,
	perfRuns: number,
	keepData: boolean,
	captureLayout: boolean,
	skipInstall = false,
): Promise<{ crashes: string[]; faults: RuntimeFault[]; metrics?: LaunchMetrics }> {
	const pkg = apkPackageId(apk);
	if (!pkg) throw new Error(`${apk}: could not determine Android package ID (ensure Android build-tools with aapt2 is installed)`);
	if (!skipInstall) {
		// Keep the emulator display awake and unlocked so `am start -W`, `screencap`, and `uiautomator` never stall behind a sleeping screen or keyguard.
		for (const cmd of [
			['shell', 'svc', 'power', 'stayon', 'true'],
			['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'],
			['shell', 'wm', 'dismiss-keyguard'],
		]) {
			try {
				adbTimed(serial, 10_000, ...cmd);
			} catch {}
		}
		if (!keepData) {
			try {
				adb(serial, 'uninstall', pkg);
			} catch {}
		}
		adbTimed(serial, 180_000, 'install', '-r', apk);
	}
	const resolved = adb(serial, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', pkg).trim().split(/\r?\n/).pop()!.trim();
	const activity = resolved.includes('/') ? resolved : `${pkg}/com.tns.NativeScriptActivity`;

	const metrics = perfRuns > 0 ? await measureAndroidLaunch(serial, pkg, activity, perfRuns, out, label) : undefined;

	const crashes: string[] = [];
	const faults: RuntimeFault[] = [];
	for (const screen of screens) {
		try {
			adb(serial, 'shell', 'am', 'force-stop', pkg);
		} catch {}
		try {
			adb(serial, 'logcat', '-c');
		} catch {}
		adb(serial, 'shell', 'am', 'start', '-W', '-n', activity);
		await sleep(2);
		let crashedInScreen = false;
		for (const [op, ...args] of screen.steps) {
			if (op === 'shot') {
				await settledShotAndroid(serial, join(out, `${label}-${screen.name}-${args[0]}.png`));
				if (captureLayout) {
					const tree = dumpAndroidTree(serial);
					if (tree) writeFileSync(join(out, `${label}-${screen.name}-${args[0]}.layout.json`), JSON.stringify(tree));
				}
			} else if (op === 'wait') await sleep(Number(args[0]));
			else if (op === 'tap') adb(serial, 'shell', 'input', 'tap', String(args[0]), String(args[1]));
			else if (op === 'tapLabel') {
				const query = String(args[0] ?? '');
				const tree = dumpAndroidTree(serial);
				const hit = tree ? findNodeByLabel(tree, query) : null;
				if (!hit) {
					faults.push({ category: 'native-error', severity: 'critical', screen: screen.name, message: `tapLabel("${query}") could not find a matching visible element`, count: 1 });
				} else {
					adb(serial, 'shell', 'input', 'tap', String(hit.x), String(hit.y));
				}
			} else if (op === 'taps') {
				const count = Number(args[2] ?? 2);
				for (let k = 0; k < count; k++) {
					adb(serial, 'shell', 'input', 'tap', String(args[0]), String(args[1]));
					await sleep(0.08);
				}
			} else if (op === 'swipe' || op === 'drag') {
				const durMs = Math.round(Number(args[4] ?? (op === 'drag' ? 0.5 : 0.2)) * 1000);
				adb(serial, 'shell', 'input', 'swipe', String(args[0]), String(args[1]), String(args[2]), String(args[3]), String(durMs));
			} else if (op === 'type') {
				adb(serial, 'shell', 'input', 'text', String(args[0]).replace(/\s/g, '%s'));
			} else if (op === 'openurl') {
				adb(serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', String(args[0]));
			} else throw new Error(`${screen.name}: unknown step ${op}`);

			if (INTERACTIVE_OPS.has(op)) {
				await sleep(0.25);
				if (!androidRunning(serial, pkg)) {
					let logOut = '';
					try {
						logOut = adb(serial, 'logcat', '-d');
					} catch {}
					const summary = latestAndroidCrashSummary(logOut);
					crashes.push(`${label} crashed during ${screen.name} after ${op}(${args.join(', ')})${summary ? ` — ${summary}` : ''}`);
					crashedInScreen = true;
					break;
				}
			}
		}
		let logOut = '';
		try {
			logOut = adb(serial, 'logcat', '-d');
		} catch {}
		if (!crashedInScreen && !androidRunning(serial, pkg)) {
			const summary = latestAndroidCrashSummary(logOut);
			crashes.push(`${label} stopped running during ${screen.name}${summary ? ` — ${summary}` : ''}`);
		}
		if (logOut) faults.push(...parseRuntimeFaults(logOut, screen.name));
	}
	try {
		adb(serial, 'shell', 'am', 'force-stop', pkg);
	} catch {}
	return { crashes, faults, metrics };
}

/** Synthesizes isolated explore probe screens from captured JS layout trees so each discovered control is probed cleanly. */
function buildExploreScreens(baseScreens: Screen[], out: string, maxPerScreen: number): Screen[] {
	const extra: Screen[] = [];
	for (const screen of baseScreens) {
		const lastShotIdx = screen.steps.map(([op], i) => (op === 'shot' ? i : -1)).filter((i) => i >= 0).pop();
		if (lastShotIdx === undefined) continue;
		const shotName = String(screen.steps[lastShotIdx][1]);
		const layoutFile = join(out, `js-${screen.name}-${shotName}.layout.json`);
		if (!existsSync(layoutFile)) continue;
		try {
			const tree = normalizeLayoutNode(JSON.parse(readFileSync(layoutFile, 'utf8')));
			const targets = discoverExploreTargets(tree, { maxTargets: maxPerScreen });
			const prefixSteps = screen.steps.slice(0, lastShotIdx).filter(([op]) => op !== 'shot');
			for (let idx = 0; idx < targets.length; idx++) {
				const t = targets[idx];
				const slug = t.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20) || `item_${idx}`;
				extra.push({
					name: `explore_${screen.name}_${idx}_${slug}`,
					steps: [...prefixSteps, ['shot', 'before'], ['tap', t.x, t.y], ['wait', 1.2], ['shot', 'after']],
				});
			}
		} catch {}
	}
	return extra;
}

export async function verifyWithReport(o: VerifyOptions): Promise<{ ok: boolean; report: VerifyReport }> {
	const platform: 'ios' | 'android' = o.platform ?? (o.compiled.endsWith('.apk') || o.js.endsWith('.apk') ? 'android' : 'ios');
	if (platform === 'ios') {
		for (const app of [o.js, o.compiled]) if (!existsSync(join(app, 'Info.plist'))) throw new Error(`${app} is not a built .app`);
	} else {
		for (const apk of [o.js, o.compiled]) if (!existsSync(apk)) throw new Error(`${apk} does not exist`);
	}

	const screens: Screen[] = o.steps
		? JSON.parse(readFileSync(o.steps, 'utf8')).screens
		: [
				{
					name: 'launch',
					steps: [
						['wait', 2],
						['shot', 'screen'],
					],
				},
			];
	mkdirSync(o.out, { recursive: true });
	const perfRuns = o.runs ?? 2;
	const keepData = !!o.keepData;
	const captureLayout = o.layoutDiff !== false || !!o.explore;
	let crashes: string[] = [];
	let jsFaults: RuntimeFault[] = [];
	let compFaults: RuntimeFault[] = [];
	let jsMetrics: LaunchMetrics | undefined;
	let compiledMetrics: LaunchMetrics | undefined;

	if (platform === 'ios') {
		const made = !o.device;
		const udid = o.device ?? makeDevice();
		const driver = new UIDriver(udid);
		try {
			try {
				simctl('boot', udid);
			} catch {}
			simctl('bootstatus', udid, '-b');
			// The clock and the signal would differ between two runs.
			simctl('status_bar', udid, 'override', '--time', '9:41', '--batteryState', 'charged', '--batteryLevel', '100', '--cellularBars', '4', '--wifiBars', '3');
			if (captureLayout || o.explore || screens.some((s) => s.steps.some(([op]) => ['tap', 'taps', 'tapLabel', 'swipe', 'drag', 'type'].includes(op)))) await driver.start();
			const jsRes = await runIos(udid, driver, o.js, 'js', screens, o.out, bundleId(o.compiled), perfRuns, keepData, captureLayout);
			jsFaults.push(...jsRes.faults);
			crashes.push(...jsRes.crashes);
			jsMetrics = jsRes.metrics;
			if (o.explore && o.explore > 0) {
				const exploreScreens = buildExploreScreens(screens, o.out, o.explore);
				if (exploreScreens.length) {
					screens.push(...exploreScreens);
					const jsExplore = await runIos(udid, driver, o.js, 'js', exploreScreens, o.out, bundleId(o.compiled), 0, true, captureLayout, true);
					jsFaults.push(...jsExplore.faults);
					crashes.push(...jsExplore.crashes);
				}
			}
			const compRes = await runIos(udid, driver, o.compiled, 'compiled', screens, o.out, bundleId(o.js), perfRuns, keepData, captureLayout);
			compFaults.push(...compRes.faults);
			crashes.push(...compRes.crashes);
			compiledMetrics = compRes.metrics;
		} finally {
			await driver.stop();
			try {
				simctl('status_bar', udid, 'clear');
			} catch {}
			if (made) {
				try {
					simctl('shutdown', udid);
				} catch {}
				try {
					simctl('delete', udid);
				} catch {}
			}
		}
	} else {
		const serial = o.device ?? findAndroidDevice();
		setAndroidDemoMode(serial, true);
		try {
			const jsRes = await runAndroid(serial, o.js, 'js', screens, o.out, perfRuns, keepData, captureLayout);
			jsFaults.push(...jsRes.faults);
			crashes.push(...jsRes.crashes);
			jsMetrics = jsRes.metrics;
			if (o.explore && o.explore > 0) {
				const exploreScreens = buildExploreScreens(screens, o.out, o.explore);
				if (exploreScreens.length) {
					screens.push(...exploreScreens);
					const jsExplore = await runAndroid(serial, o.js, 'js', exploreScreens, o.out, 0, true, captureLayout, true);
					jsFaults.push(...jsExplore.faults);
					crashes.push(...jsExplore.crashes);
				}
			}
			const compRes = await runAndroid(serial, o.compiled, 'compiled', screens, o.out, perfRuns, keepData, captureLayout);
			compFaults.push(...compRes.faults);
			crashes.push(...compRes.crashes);
			compiledMetrics = compRes.metrics;
		} finally {
			setAndroidDemoMode(serial, false);
		}
	}

	const compareOpts: CompareOptions = {
		channelTolerance: o.channelTolerance ?? 0,
		ignoreTopFraction: platform === 'ios' ? 0.06 : 0.04,
		ignoreBottomFraction: 0.02,
	};
	const shots: ShotReport[] = [];
	const stuckTransitions: StuckTransition[] = [];
	for (const screen of screens) {
		let prevShotName: string | null = null;
		let prevJsImg: DecodedPng | null = null;
		let prevCompImg: DecodedPng | null = null;
		let actionsSincePrev: string[] = [];
		for (const [op, ...stepArgs] of screen.steps) {
			if (INTERACTIVE_OPS.has(op)) {
				actionsSincePrev.push(`${op}(${stepArgs.join(', ')})`);
				continue;
			}
			if (op !== 'shot') continue;
			const name = String(stepArgs[0]);
			const jsPng = join(o.out, `js-${screen.name}-${name}.png`);
			const compPng = join(o.out, `compiled-${screen.name}-${name}.png`);
			if (!existsSync(jsPng) || !existsSync(compPng)) {
				prevShotName = null;
				prevJsImg = null;
				prevCompImg = null;
				actionsSincePrev = [];
				continue;
			}
			const diffPng = join(o.out, `diff-${screen.name}-${name}.png`);
			const compareImg = join(o.out, `compare-${screen.name}-${name}.png`);
			const res = compareAndRenderDiff(jsPng, compPng, diffPng, compareImg, compareOpts);
			const jsDecoded = decodePng(jsPng);
			const compDecoded = decodePng(compPng);
			const jsBlank = analyzeBlankScreen(jsDecoded, { ignoreTopFraction: compareOpts.ignoreTopFraction, ignoreBottomFraction: 0.04 });
			const compBlank = analyzeBlankScreen(compDecoded, { ignoreTopFraction: compareOpts.ignoreTopFraction, ignoreBottomFraction: 0.04 });

			let layout: LayoutDiffSummary | undefined;
			const jsLayoutFile = join(o.out, `js-${screen.name}-${name}.layout.json`);
			const compLayoutFile = join(o.out, `compiled-${screen.name}-${name}.layout.json`);
			if (existsSync(jsLayoutFile) && existsSync(compLayoutFile)) {
				try {
					const jsTree = normalizeLayoutNode(JSON.parse(readFileSync(jsLayoutFile, 'utf8')));
					const compTree = normalizeLayoutNode(JSON.parse(readFileSync(compLayoutFile, 'utf8')));
					const rootH = jsTree.frame.height || (platform === 'ios' ? 852 : res.height);
					layout = diffLayoutTrees(jsTree, compTree, {
						positionTolerance: platform === 'ios' ? 2 : 4,
						sizeTolerance: platform === 'ios' ? 2 : 4,
						ignoreTopPx: platform === 'ios' ? Math.round(rootH * 0.06) : Math.round(rootH * 0.04),
						ignoreBottomY: Math.round(rootH * 0.98),
					});
				} catch {}
			}
			const compiledBlank = compBlank.isBlank && !jsBlank.isBlank;
			const layoutCollapsed = !!layout && layout.jsNodes >= 4 && layout.compiledNodes <= Math.max(1, Math.floor(layout.jsNodes * 0.25));
			const blankScreen: BlankScreenInfo | undefined =
				compiledBlank || layoutCollapsed ? { jsUniformPct: jsBlank.uniformPercent, compiledUniformPct: compBlank.uniformPercent, compiledBlank, layoutCollapsed } : undefined;

			if (prevShotName && prevJsImg && prevCompImg && actionsSincePrev.length) {
				const jsDelta = compareDecodedPng(prevJsImg, jsDecoded, { channelTolerance: 4, ignoreTopFraction: compareOpts.ignoreTopFraction, ignoreBottomFraction: 0.04 }).result.diffPercent;
				const compDelta = compareDecodedPng(prevCompImg, compDecoded, { channelTolerance: 4, ignoreTopFraction: compareOpts.ignoreTopFraction, ignoreBottomFraction: 0.04 }).result.diffPercent;
				if (jsDelta >= 4 && compDelta < 1) {
					stuckTransitions.push({
						screen: screen.name,
						fromShot: prevShotName,
						toShot: name,
						action: actionsSincePrev.join(' -> '),
						jsChangePct: jsDelta,
						compiledChangePct: compDelta,
					});
				}
			}

			shots.push({
				screen: screen.name,
				shot: name,
				width: res.width,
				height: res.height,
				differ: res.differ,
				diffPercent: res.diffPercent,
				maxChannelDelta: res.maxChannelDelta,
				bbox: res.bbox,
				regions: res.regions,
				...(res.differ ? { diffImage: diffPng, compareImage: compareImg } : {}),
				...(layout ? { layout } : {}),
				...(blankScreen ? { blankScreen } : {}),
			});
			prevShotName = name;
			prevJsImg = jsDecoded;
			prevCompImg = compDecoded;
			actionsSincePrev = [];
		}
	}

	const runtimeFaults = diffRuntimeFaults(jsFaults, compFaults);
	const performance = jsMetrics && compiledMetrics ? comparePerformance(jsMetrics, compiledMetrics, o.perf) : undefined;
	const diagnostics = diagnoseVerifyResults(performance, shots, runtimeFaults, stuckTransitions);
	const report: VerifyReport = {
		platform,
		shots,
		crashes,
		...(runtimeFaults.length ? { runtimeFaults } : {}),
		...(stuckTransitions.length ? { stuckTransitions } : {}),
		...(performance ? { performance } : {}),
		diagnostics,
	};
	writeFileSync(join(o.out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
	console.log(formatVerifySummary(report, o.out));

	const visualOk = shots.every((s) => (o.maxDiffPercent !== undefined ? s.diffPercent <= o.maxDiffPercent : s.differ <= o.tolerance));
	const perfOk = !performance?.regressed;
	const hasBlankScreen = shots.some((s) => s.blankScreen?.compiledBlank || s.blankScreen?.layoutCollapsed);
	const hasCriticalFault = runtimeFaults.some((f) => f.severity === 'critical');
	const ok = !crashes.length && !hasBlankScreen && !stuckTransitions.length && !hasCriticalFault && visualOk && perfOk;
	console.log(ok ? `PASS: compiled release matches baseline (${shots.length} shots)` : `FAIL: see report and visual diffs in ${o.out}`);
	return { ok, report };
}

export async function verify(o: VerifyOptions): Promise<boolean> {
	return (await verifyWithReport(o)).ok;
}

// Run as a command (through bin/ns-compiled-verify.js or directly), not when imported.
const entry = process.argv[1] ? resolve(process.argv[1]) : '';
if (entry === fileURLToPath(import.meta.url) || entry.endsWith('ns-compiled-verify.js')) {
	const args = process.argv.slice(2);
	const opt = (name: string) => {
		const k = args.indexOf(name);
		return k >= 0 ? args[k + 1] : undefined;
	};
	const numOpt = (name: string) => {
		const raw = opt(name);
		return raw !== undefined ? Number(raw) : undefined;
	};
	const js = opt('--js'),
		compiled = opt('--compiled');
	if (!js || !compiled) {
		console.error(
			'ns-compiled-verify --js <JS .app|.apk> --compiled <compiled .app|.apk> [--platform ios|android] [--steps verify.json] [--out <dir>] [--device <udid|serial>] [--tolerance <pixels>] [--max-diff-percent <pct>] [--channel-tolerance <0..255>] [--runs <n>] [--max-launch-ms <ms>] [--max-tti-ms <ms>] [--max-launch-regression-pct <pct>] [--max-tti-regression-pct <pct>]',
		);
		process.exit(2);
	}
	const platformArg = opt('--platform');
	const exploreIdx = args.indexOf('--explore');
	const exploreVal = exploreIdx >= 0 ? (args[exploreIdx + 1] && /^\d+$/.test(args[exploreIdx + 1]) ? Number(args[exploreIdx + 1]) : 4) : undefined;
	const ok = await verify({
		js: resolve(js),
		compiled: resolve(compiled),
		platform: platformArg === 'android' || platformArg === 'ios' ? platformArg : undefined,
		steps: opt('--steps'),
		out: resolve(opt('--out') ?? 'verify-output'),
		device: opt('--device'),
		tolerance: Number(opt('--tolerance') ?? 0),
		maxDiffPercent: numOpt('--max-diff-percent'),
		channelTolerance: numOpt('--channel-tolerance'),
		runs: numOpt('--runs'),
		keepData: args.includes('--keep-data'),
		layoutDiff: !args.includes('--no-layout-diff'),
		explore: exploreVal,
		perf: {
			maxLaunchMs: numOpt('--max-launch-ms'),
			maxTtiMs: numOpt('--max-tti-ms'),
			maxLaunchRegressionPct: numOpt('--max-launch-regression-pct'),
			maxTtiRegressionPct: numOpt('--max-tti-regression-pct'),
		},
	});
	process.exit(ok ? 0 : 1);
}
