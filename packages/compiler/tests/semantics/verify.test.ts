// Unit tests for ns compile verify: PNG round-trip, perceptual diff, region clustering, heatmaps, launch/TTI telemetry, and auto-diagnostics.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareAndRenderDiff, comparePng, decodePng, encodePng } from '../../src/tools/verify-image.ts';
import { comparePerformance, diagnoseVerifyResults, formatVerifySummary, median, parseStartupLogs, writeOptimizeProfile, type ShotReport } from '../../src/tools/verify-diagnostics.ts';
import { loadDeferInits } from '../../src/driver/compile.ts';

function solidImage(w: number, h: number, r: number, g: number, b: number): Uint8Array {
	const buf = new Uint8Array(w * h * 4);
	for (let i = 0; i < w * h; i++) {
		buf[i * 4] = r;
		buf[i * 4 + 1] = g;
		buf[i * 4 + 2] = b;
		buf[i * 4 + 3] = 255;
	}
	return buf;
}

function paintRect(rgba: Uint8Array, w: number, x0: number, y0: number, rw: number, rh: number, r: number, g: number, b: number): void {
	for (let y = y0; y < y0 + rh; y++) {
		for (let x = x0; x < x0 + rw; x++) {
			const k = (y * w + x) * 4;
			rgba[k] = r;
			rgba[k + 1] = g;
			rgba[k + 2] = b;
			rgba[k + 3] = 255;
		}
	}
}

test('encodePng and decodePng round-trip RGBA images losslessly', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-verify-png-'));
	try {
		const w = 40,
			h = 30;
		const src = solidImage(w, h, 20, 40, 80);
		paintRect(src, w, 5, 6, 10, 8, 220, 120, 30);
		const file = join(dir, 'sample.png');
		writeFileSync(file, encodePng(w, h, src));
		const dec = decodePng(file);
		assert.equal(dec.width, w);
		assert.equal(dec.height, h);
		assert.deepEqual(dec.rgba, src);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('comparePng respects channelTolerance and clusters separated card mismatches into distinct regions', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-verify-diff-'));
	try {
		const w = 120,
			h = 200;
		const js = solidImage(w, h, 245, 245, 245);
		const compiled = solidImage(w, h, 245, 245, 245);

		// Subpixel anti-aliasing jitter (delta = 2) ignored when channelTolerance = 2.
		paintRect(compiled, w, 5, 5, 10, 10, 243, 245, 247);
		// Two distinct card spacing mismatches separated vertically.
		paintRect(compiled, w, 12, 30, 80, 20, 30, 60, 200);
		paintRect(compiled, w, 12, 120, 60, 15, 200, 40, 40);

		const jsFile = join(dir, 'js.png');
		const compFile = join(dir, 'compiled.png');
		const diffFile = join(dir, 'diff.png');
		const compareFile = join(dir, 'compare.png');
		writeFileSync(jsFile, encodePng(w, h, js));
		writeFileSync(compFile, encodePng(w, h, compiled));

		const strict = comparePng(jsFile, compFile, { channelTolerance: 0, ignoreBottomFraction: 0 });
		assert.equal(strict.differ, 10 * 10 + 80 * 20 + 60 * 15);

		const rendered = compareAndRenderDiff(jsFile, compFile, diffFile, compareFile, { channelTolerance: 2, ignoreBottomFraction: 0 });
		assert.equal(rendered.differ, 80 * 20 + 60 * 15);
		assert.equal(rendered.regions.length, 2);
		assert.equal(rendered.regions[0].x, 12);
		assert.equal(rendered.regions[0].y, 30);
		assert.equal(rendered.regions[0].width, 80);
		assert.equal(rendered.regions[0].height, 20);
		assert.equal(rendered.regions[1].x, 12);
		assert.equal(rendered.regions[1].y, 120);
		assert.equal(rendered.regions[1].width, 60);
		assert.equal(rendered.regions[1].height, 15);

		assert.ok(existsSync(diffFile));
		assert.ok(existsSync(compareFile));
		const decDiff = decodePng(diffFile);
		assert.equal(decDiff.width, w);
		assert.equal(decDiff.height, h);
		const decCompare = decodePng(compareFile);
		assert.equal(decCompare.width, w * 3 + 16);
		assert.equal(decCompare.height, h);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('parseStartupLogs extracts iOS and Android NS_VERIFY_STARTUP and NS_VERIFY_FIRST_FRAME payloads', () => {
	const log = `
12-05 16:00:01.100 1234 1234 I NSVerify: NS_VERIFY_STARTUP {"coreInitMs":42.5,"appInitMs":185.25,"extractMs":12.0,"totalPreRunMs":240.0,"initCount":140,"slowInits":[{"name":"node_modules/@nativescript/rive/index.android.ts","ms":78.4},{"name":"src/app/services/session-storage.service.ts","ms":34.2}]}
12-05 16:00:01.420 1234 1234 I NSVerify: NS_VERIFY_FIRST_FRAME {"ms":310.5}
`;
	const parsed = parseStartupLogs(log);
	assert.ok(parsed);
	assert.equal(parsed.coreInitMs, 42.5);
	assert.equal(parsed.appInitMs, 185.25);
	assert.equal(parsed.extractMs, 12.0);
	assert.equal(parsed.initCount, 140);
	assert.equal(parsed.firstFrameMs, 310.5);
	assert.equal(parsed.slowInits.length, 2);
	assert.equal(parsed.slowInits[0].name, 'node_modules/@nativescript/rive/index.android.ts');

	// Separate NS_VERIFY_SLOW_INIT lines (avoids iOS OSLog 1024-byte truncation)
	const splitLog = `
2026-12-05 19:00:01.000 Df app[1:1] NS_VERIFY_STARTUP {"coreInitMs":84.5,"appInitMs":710.2,"extractMs":0,"totalPreRunMs":1391.9,"initCount":458}
2026-12-05 19:00:01.001 Df app[1:1] NS_VERIFY_SLOW_INIT {"name":"src/a.ts","ms":12.4}
2026-12-05 19:00:01.002 Df app[1:1] NS_VERIFY_SLOW_INIT {"name":"src/main.ts","ms":594.1}
2026-12-05 19:00:01.003 Df app[1:1] NS_VERIFY_FIRST_FRAME {"ms":1391.9}
`;
	const splitParsed = parseStartupLogs(splitLog);
	assert.ok(splitParsed);
	assert.equal(splitParsed.initCount, 458);
	assert.equal(splitParsed.slowInits.length, 2);
	assert.equal(splitParsed.slowInits[0].name, 'src/main.ts');
	assert.equal(splitParsed.slowInits[0].ms, 594.1);

	// Truncated single-line OSLog fallback recovery
	const truncLog = `2026-12-05 19:00:20.465 Df app[1:1] NS_VERIFY_STARTUP {"coreInitMs":101.27,"appInitMs":792.86,"extractMs":0,"totalPreRunMs":1591.50,"initCount":458,"slowInits":[{"name":"src/main.ts","ms":672.15},{"name":"pkg/trunc<…>`;
	const truncParsed = parseStartupLogs(truncLog);
	assert.ok(truncParsed);
	assert.equal(truncParsed.coreInitMs, 101.27);
	assert.equal(truncParsed.slowInits.length, 1);
	assert.equal(truncParsed.slowInits[0].name, 'src/main.ts');
});

test('comparePerformance detects budgets and regressions and diagnoseVerifyResults classifies auto-fix vs user advisories', () => {
	assert.equal(median([900, 1200, 1000]), 1000);
	assert.equal(median([800, 1000]), 900);

	const js = { coldLaunchMs: 800, ttiMs: 1400, runs: [{ coldLaunchMs: 800, ttiMs: 1400 }] };
	const compiled = {
		coldLaunchMs: 1450,
		ttiMs: 2600,
		runs: [{ coldLaunchMs: 1450, ttiMs: 2600 }],
		startup: {
			coreInitMs: 190,
			appInitMs: 420,
			extractMs: 180,
			totalPreRunMs: 790,
			initCount: 150,
			firstFrameMs: 840,
			slowInits: [
				{ name: 'app/main.ts', ms: 65 },
				{ name: '@nativescript/rive@1.0.0 index.ios.ts', ms: 92 },
				{ name: 'src/services/session-storage.service.ts', ms: 48 },
			],
		},
	};
	const perf = comparePerformance(js, compiled, { maxLaunchMs: 1200, maxTtiMs: 2000 });
	assert.equal(perf.regressed, true);
	assert.ok(perf.reasons.length >= 2);

	const shots: ShotReport[] = [
		{
			screen: 'home',
			shot: 'cards',
			width: 1170,
			height: 2532,
			differ: 12000,
			diffPercent: 0.41,
			maxChannelDelta: 210,
			bbox: [32, 400, 1138, 1200],
			regions: [
				{ x: 32, y: 400, width: 1106, height: 180, pixels: 7000, percent: 0.24 },
				{ x: 32, y: 980, width: 1106, height: 180, pixels: 5000, percent: 0.17 },
			],
			diffImage: '/tmp/diff-home-cards.png',
			compareImage: '/tmp/compare-home-cards.png',
		},
	];

	const diags = diagnoseVerifyResults(perf, shots);
	const autoFixes = diags.filter((d) => d.kind === 'compiler-auto');
	assert.equal(autoFixes.length, 1);
	assert.equal(autoFixes[0].deferCandidate, '@nativescript/rive@1.0.0 index.ios.ts');
	assert.ok(!autoFixes.some((d) => d.deferCandidate === 'app/main.ts'), 'boot-critical entry must never be auto-deferred');
	assert.ok(diags.some((d) => d.kind === 'user-advisory' && d.file === 'src/services/session-storage.service.ts'));
	assert.ok(diags.some((d) => d.kind === 'compiler-config' && d.title.includes('Localized layout/style mismatch')));

	const summary = formatVerifySummary({ platform: 'ios', shots, crashes: [], performance: perf, diagnostics: diags }, '/tmp/out');
	assert.match(summary, /Cold Launch : JS 800ms \| Compiled 1450ms/);
	assert.match(summary, /\[AUTO-FIX\]/);
	assert.match(summary, /\[ADVISORY\]/);
});

test('writeOptimizeProfile writes and merges ns-compiled.profile.json cleanly', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-verify-profile-'));
	try {
		const first = writeOptimizeProfile(dir, 'ios', ['@nativescript/rive']);
		assert.equal(first.previous, null);
		const second = writeOptimizeProfile(dir, 'ios', ['@nativescript/rive', 'nativescript-klaviyo']);
		assert.ok(second.previous !== null);
		const parsed = JSON.parse(readFileSync(second.path, 'utf8'));
		assert.deepEqual(parsed.ios.deferInits, ['@nativescript/rive', 'nativescript-klaviyo']);

		// loadDeferInits merges explicit + nativescript.config.ts + platform-scoped ns-compiled.profile.json.
		writeFileSync(join(dir, 'nativescript.config.ts'), `export default { release: { deferInits: ['analytics-sdk'] } };\n`);
		assert.deepEqual(loadDeferInits(dir, 'ios', ['extra-mod']).sort(), ['@nativescript/rive', 'analytics-sdk', 'extra-mod', 'nativescript-klaviyo']);
		assert.deepEqual(loadDeferInits(dir, 'android').sort(), ['analytics-sdk']);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
