// The classpath an Android build's Kotlin is checked against: android.jar, core's widgets, the plugins' archives,
// Gradle-resolved compileClasspath artifacts (cached by dependency fingerprint), and androidx/Maven artifacts in the
// Gradle cache as offline fallback.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { ClassPath, androidJar, defaultGradleCache, newer } from './classfiles.ts';
import { kotlinString } from '../syntax.ts';
import { cacheDir, gradleWrapper, KIT_ANDROID } from '../../driver/paths.ts';

/** The SDK the generated Gradle project compiles against (targets/android/build.ts). */
const COMPILE_SDK = 36;
/** The Android Gradle Plugin version the generated project uses (targets/android/build.ts). */
const AGP_VERSION = '8.12.1';
/** The Kotlin the generated app builds with (targets/android/build.ts). */
const KOTLIN_VERSION = '2.2.20';
const KIT_GRADLE = join(KIT_ANDROID, 'build.gradle.kts');
const CACHE_SCHEMA_VERSION = 1;
const CP_PREFIX = 'NS_CP_ENTRY=';

export interface AndroidClasspathExclude {
	group?: string;
	module?: string;
}

export interface AndroidClasspathDependency {
	configuration?: 'implementation' | 'api' | 'compileOnly' | 'runtimeOnly' | 'annotationProcessor';
	coords: string;
	platform?: boolean;
	excludes?: AndroidClasspathExclude[];
}

export interface AndroidClasspathPlugins {
	archives: string[];
	dependencies: AndroidClasspathDependency[];
	repositories?: string[];
	constraints?: { configuration?: string; coords: string }[];
	excludes?: AndroidClasspathExclude[];
	minSdk?: number;
}

export interface AndroidClasspathOptions {
	/** Resolve compileClasspath via Gradle on cache miss so cold machines and transitive/dynamic Maven deps work on run #1. */
	resolveWithGradle?: boolean;
	/** Cache directory for fingerprint -> resolved classpath JSON files (defaults to `cacheDir('android-classpath')`). */
	cacheRoot?: string;
	/** Override the Gradle artifact cache directory (defaults to `defaultGradleCache()`). */
	gradleCache?: string;
	/** Optional progress/warning logger. */
	say?: (message: string) => void;
	/** Optional custom Gradle runner (for tests): given the generated resolver project directory, returns resolved archive paths. */
	runGradle?: (projectDir: string) => string[];
}

interface ClasspathCacheEntry {
	version: number;
	archives: string[];
}

/** Extract `group:artifact:version` coordinates from a Gradle file (skipping interpolated `$` versions). */
export function extractGradleMavenCoords(text: string): { group: string; artifact: string; version: string; coords: string }[] {
	const out: { group: string; artifact: string; version: string; coords: string }[] = [];
	const seen = new Set<string>();
	for (const m of text.matchAll(/["']([a-z][\w.-]*):([\w.-]+):([\w.+$-]+)["']/g)) {
		const [, group, artifact, version] = m;
		if (version.includes('$')) continue;
		const coords = `${group}:${artifact}:${version}`;
		if (seen.has(coords)) continue;
		seen.add(coords);
		out.push({ group, artifact, version, coords });
	}
	return out;
}

/** Extract explicit `maven { url ... }` repository URLs from a Gradle script. */
function extractGradleRepoUrls(text: string): string[] {
	const urls = new Set<string>();
	for (const m of text.matchAll(/\burl\s*(?:=|\s)\s*(?:uri\s*\(\s*)?["'](https?:\/\/[^"']+)["']/g)) {
		urls.add(m[1]);
	}
	return [...urls].sort();
}

/**
 * Deterministic SHA-256 fingerprint of every input that affects Android compileClasspath resolution:
 * toolchain versions, Gradle cache location, kit-android dependencies, plugin Maven deps/repos/constraints/excludes,
 * and `App_Resources/Android/app.gradle`.
 */
export function androidClasspathFingerprint(
	plugins?: AndroidClasspathPlugins,
	appGradle?: string | null,
	gradleCache: string = defaultGradleCache(),
): string {
	const h = createHash('sha256');
	h.update(`recipe:android-classpath-v${CACHE_SCHEMA_VERSION}\n`);
	h.update(`compileSdk:${COMPILE_SDK}\nagp:${AGP_VERSION}\nkotlin:${KOTLIN_VERSION}\n`);
	h.update(`gradleCache:${resolve(gradleCache)}\n`);
	h.update(`kitGradle:${existsSync(KIT_GRADLE) ? readFileSync(KIT_GRADLE, 'utf8') : ''}\n`);
	h.update(`appGradle:${appGradle && existsSync(appGradle) ? readFileSync(appGradle, 'utf8') : ''}\n`);
	h.update(`minSdk:${plugins?.minSdk ?? 24}\n`);
	const repos = [...new Set(plugins?.repositories ?? [])].sort();
	h.update(`repos:${JSON.stringify(repos)}\n`);
	const deps = (plugins?.dependencies ?? [])
		.map((d) => ({
			configuration: d.configuration ?? 'implementation',
			coords: d.coords,
			platform: !!d.platform,
			excludes: (d.excludes ?? []).map((e) => ({ group: e.group ?? '', module: e.module ?? '' })).sort((a, b) => `${a.group}:${a.module}`.localeCompare(`${b.group}:${b.module}`)),
		}))
		.sort((a, b) => `${a.configuration}:${a.coords}:${a.platform}`.localeCompare(`${b.configuration}:${b.coords}:${b.platform}`));
	h.update(`deps:${JSON.stringify(deps)}\n`);
	const constraints = (plugins?.constraints ?? [])
		.map((c) => `${c.configuration ?? 'implementation'}:${c.coords}`)
		.sort();
	h.update(`constraints:${JSON.stringify(constraints)}\n`);
	const excludes = (plugins?.excludes ?? [])
		.map((e) => `${e.group ?? ''}:${e.module ?? ''}`)
		.sort();
	h.update(`excludes:${JSON.stringify(excludes)}\n`);
	return h.digest('hex');
}

function readCachedClasspath(cacheFile: string): string[] | null {
	if (!existsSync(cacheFile)) return null;
	try {
		const parsed = JSON.parse(readFileSync(cacheFile, 'utf8')) as Partial<ClasspathCacheEntry>;
		if (parsed.version !== CACHE_SCHEMA_VERSION || !Array.isArray(parsed.archives) || parsed.archives.length === 0) return null;
		const valid = parsed.archives.every((p) => typeof p === 'string' && existsSync(p));
		return valid ? parsed.archives : null;
	} catch {
		return null;
	}
}

function writeCachedClasspath(cacheFile: string, archives: string[]): void {
	if (!archives.length) return;
	try {
		mkdirSync(join(cacheFile, '..'), { recursive: true });
		const entry: ClasspathCacheEntry = { version: CACHE_SCHEMA_VERSION, archives };
		writeFileSync(cacheFile, JSON.stringify(entry, null, 2) + '\n');
	} catch {
		// Cache write failure is non-fatal.
	}
}

function formatExclude(e: AndroidClasspathExclude): string {
	const parts = [e.group !== undefined ? `group = ${kotlinString(e.group)}` : '', e.module !== undefined ? `module = ${kotlinString(e.module)}` : ''].filter(Boolean);
	return `exclude(${parts.join(', ')})`;
}

function writeResolverProject(
	projectDir: string,
	plugins: AndroidClasspathPlugins | undefined,
	appGradle: string | null | undefined,
	mode: 'apply-app-gradle' | 'extracted-coords',
): void {
	const kitDeps = existsSync(KIT_GRADLE) ? extractGradleMavenCoords(readFileSync(KIT_GRADLE, 'utf8')).map((c) => c.coords) : [];
	const appGradleText = appGradle && existsSync(appGradle) ? readFileSync(appGradle, 'utf8') : '';
	const extractedAppDeps = mode === 'extracted-coords' && appGradleText ? extractGradleMavenCoords(appGradleText).map((c) => c.coords) : [];
	const extractedAppRepos = mode === 'extracted-coords' && appGradleText ? extractGradleRepoUrls(appGradleText) : [];
	const repos = [...new Set([...(plugins?.repositories ?? []), ...extractedAppRepos])].sort();
	const minSdk = Math.max(24, plugins?.minSdk ?? 24);

	writeFileSync(
		join(projectDir, 'settings.gradle.kts'),
		`pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
${repos.map((r) => `        maven { url = uri(${kotlinString(r)}) }\n`).join('')}    }
}
rootProject.name = "ns-classpath-resolver"
`,
	);

	writeFileSync(
		join(projectDir, 'gradle.properties'),
		`org.gradle.jvmargs=-Xmx2g -Dfile.encoding=UTF-8
android.useAndroidX=true
android.enableJetifier=true
`,
	);

	const depLines: string[] = [
		`    implementation(${kotlinString(`org.jetbrains.kotlin:kotlin-stdlib:${KOTLIN_VERSION}`)})`,
		...kitDeps.map((c) => `    implementation(${kotlinString(c)})`),
	];
	for (const d of plugins?.dependencies ?? []) {
		const cfg = d.configuration ?? 'implementation';
		if (cfg === 'runtimeOnly' || cfg === 'annotationProcessor') continue;
		const gradleCfg = cfg === 'compileOnly' ? 'compileOnly' : 'implementation';
		const spec = d.platform ? `platform(${kotlinString(d.coords)})` : kotlinString(d.coords);
		if (!d.excludes?.length) {
			depLines.push(`    ${gradleCfg}(${spec})`);
		} else {
			depLines.push(`    ${gradleCfg}(${spec}) {\n${d.excludes.map((e) => `        ${formatExclude(e)}\n`).join('')}    }`);
		}
	}
	for (const c of extractedAppDeps) {
		depLines.push(`    implementation(${kotlinString(c)})`);
	}
	const constraintLines = (plugins?.constraints ?? [])
		.filter((c) => c.configuration !== 'runtimeOnly' && c.configuration !== 'annotationProcessor')
		.map((c) => `        implementation(${kotlinString(c.coords)})`);
	const constraintsBlock = constraintLines.length ? `    constraints {\n${constraintLines.join('\n')}\n    }\n` : '';

	const excludesBlock = plugins?.excludes?.length
		? `\nconfigurations.all {\n${plugins.excludes.map((e) => `    ${formatExclude(e)}\n`).join('')}}\n`
		: '';

	const applyAppGradle =
		mode === 'apply-app-gradle' && appGradle && existsSync(appGradle)
			? `\napply(from = ${kotlinString(resolve(appGradle))})\nif ((android.defaultConfig.minSdk ?: 0) < ${minSdk}) {\n    android.defaultConfig.minSdk = ${minSdk}\n}\n`
			: '';

	writeFileSync(
		join(projectDir, 'build.gradle.kts'),
		`plugins {
    id("com.android.application") version "${AGP_VERSION}"
}

android {
    namespace = "org.nativescript.classpathresolver"
    compileSdk = ${COMPILE_SDK}

    defaultConfig {
        applicationId = "org.nativescript.classpathresolver"
        minSdk = ${minSdk}
        targetSdk = ${COMPILE_SDK}
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

repositories {
    google()
    mavenCentral()
${repos.map((r) => `    maven { url = uri(${kotlinString(r)}) }\n`).join('')}}

dependencies {
${depLines.join('\n')}
${constraintsBlock}}
${excludesBlock}${applyAppGradle}
tasks.register("printCompileClasspath") {
    doLast {
        val cfg = configurations.findByName("releaseCompileClasspath")
            ?: configurations.findByName("debugCompileClasspath")
        val files = cfg?.incoming?.artifactView {
            isLenient = true
        }?.files?.files ?: emptySet()
        for (f in files.sortedBy { it.absolutePath }) {
            if (f.isFile && (f.name.endsWith(".jar") || f.name.endsWith(".aar"))) {
                println("${CP_PREFIX}\${f.absolutePath}")
            }
        }
    }
}
`,
	);
}

function defaultRunGradle(projectDir: string): string[] {
	const cmd = gradleWrapper(['-p', projectDir, 'printCompileClasspath', '--console=plain', '-q']);
	const out = execFileSync(cmd.command, cmd.args, {
		cwd: projectDir,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe'],
		maxBuffer: 32 * 1024 * 1024,
	});
	const tempPrefix = resolve(projectDir) + sep;
	const entries: string[] = [];
	const seen = new Set<string>();
	for (const line of out.split(/\r?\n/)) {
		if (!line.startsWith(CP_PREFIX)) continue;
		const p = line.slice(CP_PREFIX.length).trim();
		if (!p || seen.has(p) || resolve(p).startsWith(tempPrefix) || !existsSync(p)) continue;
		seen.add(p);
		entries.push(p);
	}
	return entries;
}

/**
 * Resolves the exact Android compileClasspath JAR/AAR paths via Gradle and caches them under `cacheRoot` keyed by
 * `androidClasspathFingerprint`. Returns an empty array on offline/Gradle failure so callers fall back cleanly to
 * scanning the local Gradle artifact cache.
 */
export function resolveAndroidGradleClasspath(
	plugins?: AndroidClasspathPlugins,
	appGradle?: string | null,
	options: AndroidClasspathOptions = {},
): string[] {
	const gradleCache = options.gradleCache ?? defaultGradleCache();
	const cacheRoot = options.cacheRoot ?? cacheDir('android-classpath');
	const fp = androidClasspathFingerprint(plugins, appGradle, gradleCache);
	const cacheFile = join(cacheRoot, `${fp}.json`);
	const cached = readCachedClasspath(cacheFile);
	if (cached) return cached;

	if (process.env.NS_SKIP_GRADLE_CLASSPATH === '1') return [];

	const run = options.runGradle ?? defaultRunGradle;
	const hasAppGradle = !!(appGradle && existsSync(appGradle));
	const modes: ('apply-app-gradle' | 'extracted-coords')[] = hasAppGradle ? ['apply-app-gradle', 'extracted-coords'] : ['extracted-coords'];

	for (let i = 0; i < modes.length; i++) {
		const mode = modes[i];
		const projectDir = mkdtempSync(join(tmpdir(), 'ns-android-cp-'));
		try {
			writeResolverProject(projectDir, plugins, appGradle, mode);
			const resolved = run(projectDir);
			if (resolved.length > 0) {
				writeCachedClasspath(cacheFile, resolved);
				options.say?.(`resolved ${resolved.length} Android compileClasspath archives via Gradle`);
				return resolved;
			}
		} catch (err) {
			const isLast = i === modes.length - 1;
			if (isLast) {
				const reason = err instanceof Error ? err.message.split('\n')[0] : String(err);
				options.say?.(`Gradle classpath pre-resolution fell back to local Gradle cache (${reason})`);
			}
		} finally {
			rmSync(projectDir, { recursive: true, force: true });
		}
	}
	return [];
}

/**
 * The classpath translated code is checked against: android.jar, core's widgets AAR, the plugins'
 * archives, Gradle-resolved compileClasspath archives (when `options.resolveWithGradle` is set),
 * and androidx/Maven artifacts in the local Gradle cache as fallback.
 */
export function androidClassPath(
	widgetsAar: string | null,
	plugins?: AndroidClasspathPlugins,
	appGradle?: string | null,
	options: AndroidClasspathOptions = {},
): ClassPath {
	const pinned = new Map<string, string>();
	const pin = (artifact: string, version: string) => {
		if (!pinned.has(artifact) || newer(version, pinned.get(artifact)!)) pinned.set(artifact, version);
	};
	if (existsSync(KIT_GRADLE)) {
		for (const c of extractGradleMavenCoords(readFileSync(KIT_GRADLE, 'utf8'))) pin(`${c.group}:${c.artifact}`, c.version);
	}
	if (appGradle && existsSync(appGradle)) {
		for (const c of extractGradleMavenCoords(readFileSync(appGradle, 'utf8'))) pin(`${c.group}:${c.artifact}`, c.version);
	}
	for (const d of plugins?.dependencies ?? []) {
		const [group, artifact, version] = d.coords.split(':');
		if (version) pin(`${group}:${artifact}`, version);
	}
	pin('org.jetbrains.kotlin:kotlin-stdlib', KOTLIN_VERSION);

	const gradleCache = options.gradleCache ?? defaultGradleCache();
	const gradleArchives = options.resolveWithGradle ? resolveAndroidGradleClasspath(plugins, appGradle, options) : [];
	return new ClassPath(
		[androidJar(COMPILE_SDK), ...(widgetsAar ? [widgetsAar] : []), ...(plugins?.archives ?? []), ...gradleArchives],
		pinned,
		gradleCache,
	);
}
