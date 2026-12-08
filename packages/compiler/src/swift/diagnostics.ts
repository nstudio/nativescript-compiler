// Swift compiler diagnostics in a compiled iOS project, mapped back to the
// app's TypeScript source. Statements carry `#sourceLocation(file:, line:)`,
// which swiftc reports directly, while declarations, headers and reset regions
// still report `<project>/Sources/Foo.swift:<line>:<col>: error: ...`.
// This maps those generated-file lines back via the nearest `#sourceLocation`
// or the file's `// Compiled by ns-compiled from ...` header.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

const HEADER_RE = /^\/\/ Compiled by ns-compiled from ([^;]+?)(?:;.*)?$/;
const SOURCE_LOC_RE = /^\s*#sourceLocation\(file:\s*"([^"]+)",\s*line:\s*(\d+)\)/;
const SOURCE_RESET_RE = /^\s*#sourceLocation\(\s*\)/;

interface SwiftSourceIndex {
	readonly headerFile: string | null;
	/** Nearest preceding `#sourceLocation` at each 1-based generated line, or null when reset/outside. */
	readonly atLine: readonly ({ file: string; line: number } | null)[];
}

function indexSwiftFile(filePath: string): SwiftSourceIndex | null {
	if (!existsSync(filePath)) return null;
	const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
	const headerFile = lines[0] ? (HEADER_RE.exec(lines[0])?.[1]?.trim() ?? null) : null;
	const atLine: ({ file: string; line: number } | null)[] = [null];
	let current: { file: string; line: number } | null = null;
	for (let i = 0; i < lines.length; i++) {
		const text = lines[i];
		const loc = SOURCE_LOC_RE.exec(text);
		if (loc) {
			current = { file: loc[1], line: Number(loc[2]) };
		} else if (SOURCE_RESET_RE.test(text)) {
			current = null;
		}
		atLine.push(current);
	}
	return { headerFile, atLine };
}

/** `log` with each `error:`/`warning:`/`note:` line in a generated Swift file annotated with its TypeScript source. */
export function mapSwiftDiagnostics(log: string, project: string): string {
	const roots = [...new Set([resolve(project), ...(existsSync(project) ? [realpathSync(project)] : [])].map((r) => r.replace(/\\/g, '/')))];
	const cache = new Map<string, SwiftSourceIndex | null>();
	const load = (filePath: string): SwiftSourceIndex | null => {
		if (!cache.has(filePath)) cache.set(filePath, indexSwiftFile(filePath));
		return cache.get(filePath)!;
	};
	return log.replace(/^([^\r\n:]+?([^/\\\s:]+\.swift)):(\d+):(\d+): (error|warning|note): (.*)$/gm, (whole, rawPath: string, name: string, lineStr: string, col: string, level: string, message: string) => {
		const norm = rawPath.replace(/\\/g, '/');
		const matchedRoot = roots.find((r) => norm.startsWith(r + '/Sources/'));
		if (!matchedRoot) return whole;
		const rel = norm.slice(matchedRoot.length + 1);
		const idx = load(join(project, rel));
		if (!idx) return whole;
		const line = Number(lineStr);
		const loc = idx.atLine[line] ?? null;
		if (loc) return `${loc.file}:${loc.line}: ${level}: ${message} (${name}:${line}:${col})`;
		if (idx.headerFile) return `${idx.headerFile}:1: ${level}: ${message} (${name}:${line}:${col})`;
		return whole;
	});
}
