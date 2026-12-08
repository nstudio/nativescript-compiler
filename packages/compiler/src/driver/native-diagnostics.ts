// Concise, actionable summaries for native Swift/Kotlin build failures so
// developers see mapped TypeScript sites first and can distinguish compiler
// codegen errors from native SDK/dependency/signing issues.
import { ISSUES_URL } from '../semantics/refusals.ts';

export interface NativeDiagnosticItem {
	readonly source: string;
	readonly message: string;
	readonly generated: string | null;
}

export interface NativeBuildSummary {
	readonly platform: 'ios' | 'android';
	readonly generatedErrors: readonly NativeDiagnosticItem[];
	readonly nativeErrors: readonly NativeDiagnosticItem[];
}

const MAX_SHOWN = 8;

const GENERATED_SUFFIX_RE = /\(([^()\s]+\.(?:swift|kt):\d+:\d+)\)$/;
const KOTLIN_ERROR_RE = /^e:\s+(.+?):(\d+):(?:\d+)?\s*(.*)$/;
const SWIFT_ERROR_RE = /^([^\r\n:]+):(\d+)(?::\d+)?:\s+error:\s+(.*)$/;
const GENERIC_NATIVE_ERROR_RE = /^(?:FAILURE:\s+.+|Execution failed for task .+|\*\* BUILD FAILED \*\*|ld:\s+.+|clang:\s+error:\s+.+|error:\s+.+)$/;

/** Extracts deduplicated generated-code errors vs native toolchain/dependency errors from mapped build output. */
export function summarizeNativeErrors(platform: 'ios' | 'android', mappedLog: string): NativeBuildSummary {
	const generatedErrors: NativeDiagnosticItem[] = [];
	const nativeErrors: NativeDiagnosticItem[] = [];
	const seen = new Set<string>();
	for (const rawLine of mappedLog.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line) continue;
		const parsed = platform === 'android' ? KOTLIN_ERROR_RE.exec(line) : SWIFT_ERROR_RE.exec(line);
		if (parsed) {
			const file = parsed[1];
			const lineNo = parsed[2];
			let message = parsed[3].trim();
			const genMatch = GENERATED_SUFFIX_RE.exec(message);
			const generated = genMatch ? genMatch[1] : null;
			if (genMatch) message = message.slice(0, genMatch.index).trim();
			const source = `${file}:${lineNo}`;
			const isTsSource = /\.[cm]?[jt]sx?(?::\d+)?$/.test(file) || !!generated;
			const key = `${source}|${message}`;
			if (seen.has(key)) continue;
			seen.add(key);
			const item: NativeDiagnosticItem = { source, message, generated };
			if (isTsSource) generatedErrors.push(item);
			else nativeErrors.push(item);
			continue;
		}
		if (GENERIC_NATIVE_ERROR_RE.test(line)) {
			const key = `native|${line}`;
			if (seen.has(key)) continue;
			seen.add(key);
			nativeErrors.push({ source: platform === 'ios' ? 'xcodebuild' : 'gradle', message: line, generated: null });
		}
	}
	return { platform, generatedErrors, nativeErrors };
}

/** Formats a compact footer summarizing mapped native build errors, or '' if no errors were recognized. */
export function formatNativeBuildSummary(platform: 'ios' | 'android', mappedLog: string): string {
	const { generatedErrors, nativeErrors } = summarizeNativeErrors(platform, mappedLog);
	if (!generatedErrors.length && !nativeErrors.length) return '';
	const tool = platform === 'ios' ? 'Swift/Xcode' : 'Kotlin/Gradle';
	const lines: string[] = ['', `[ns-compiled] ${tool} build error summary:`];
	if (generatedErrors.length) {
		lines.push(`  Compiled TypeScript codegen errors (${generatedErrors.length}):`);
		for (const item of generatedErrors.slice(0, MAX_SHOWN)) {
			lines.push(`    - ${item.source}: ${item.message}${item.generated ? ` [${item.generated}]` : ''}`);
		}
		if (generatedErrors.length > MAX_SHOWN) lines.push(`    ... and ${generatedErrors.length - MAX_SHOWN} more`);
		lines.push(`  Note: errors in generated ${platform === 'ios' ? 'Swift' : 'Kotlin'} from valid TypeScript are usually compiler bugs — please report at ${ISSUES_URL}`);
	}
	if (nativeErrors.length) {
		lines.push(`  Native project / dependency errors (${nativeErrors.length}):`);
		for (const item of nativeErrors.slice(0, MAX_SHOWN)) {
			lines.push(`    - ${item.source}: ${item.message}`);
		}
		if (nativeErrors.length > MAX_SHOWN) lines.push(`    ... and ${nativeErrors.length - MAX_SHOWN} more`);
	}
	return lines.join('\n') + '\n';
}
