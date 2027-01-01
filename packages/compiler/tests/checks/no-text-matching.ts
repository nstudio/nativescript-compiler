#!/usr/bin/env node
// Emitted-code text-matching guard: backends record facts structurally on `CodeMarks` / `SwiftMarks` / `TrackedSubst`
// (and `trackThrows`) rather than re-parsing emitted Swift/Kotlin text with regexes or string prefixes/suffixes.
//   node packages/compiler/tests/checks/no-text-matching.ts
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

const src = resolve(import.meta.dirname, '../../src');

interface Rule {
	readonly id: string;
	readonly description: string;
	readonly regex: RegExp;
}

/** Patterns that inspect emitted Swift/Kotlin expression or statement text instead of structured marks/effects. */
const RULES: readonly Rule[] = [
	{
		id: 'try-regex',
		description: 'regex matching emitted `try`/`throw` text (use `marks.trackThrows` / `marks.hasTry`)',
		regex: /\/[^/\n]*(?:\\btry\\b|\\btry\\s|\\b\(\?:try\|throw\)\\b|\^\\s\*try\\b)[^/\n]*\/\.(?:test|exec)\(/,
	},
	{
		id: 'try-replace',
		description: 'regex stripping emitted `try ` prefix (use `marks.afterTry` or omit `try ` before wrapping)',
		regex: /\.replace\(\s*\/\^try\\s\+\/|\.replace\(\s*\/\^try \//,
	},
	{
		id: 'helper-regex',
		description: 'regex matching emitted runtime helper or cell names (record a structured `Mark` on `CodeMarks`/`SwiftMarks`)',
		regex: /\/[^/\n]*(?:FunctionCell_|JSPromise<.*(?:resolve|reject|race|any)|jsLenient(?:String|Number|Bool)|jsArrayOf|jsSet\\\(|jsGet\\\(|jsUnwrap\\\(|jsImplicit\\\(|jsCannot|fromScript|adapting\\\(|__tdz_set_|\\\[jsKey:|\\\.to\\w\*Array)[^/\n]*\/\.(?:test|exec)\(/,
	},
	{
		id: 'cast-regex',
		description: 'regex matching emitted `as!` / `as?` / `as Class` cast text (use `marks.presentCast` / `marks.isOptionalCast` / `marks.isNonOptionalCast`)',
		regex: /\/[^/\n]*(?:\\bas\[!\?\]|\\bas!\\s|\\bas\?\\s|\\bas \(\[a-z\])[^/\n]*\/\.(?:test|exec)\(/,
	},
	{
		id: 'runtime-prefix',
		description: 'prefix/substring matching on emitted `RT.*` helper calls (use `marks.isHelper` / `marks.markOf`)',
		regex: /\.(?:startsWith|includes)\(\s*`(?:\()?(\$\{RT\.(?:jsUnwrap|jsAnd|jsCallMethodIfPresent|jsGet|jsLenientString|jsToString|jsNullishCoalesce|jsImplicit|jsArrayFrom)\}\()/,
	},
	{
		id: 'emitted-suffix',
		description: 'suffix/substring matching on emitted `.optional` / `::class.java` / `.self` / `::` / `.untyped(` (use `marks.nullishOptionalBase` / `marks.classRefOf` / `marks.isFnRef` / `subst.trackReads`)',
		regex: /\.(?:endsWith\(\s*['"](?:\.optional|::class\.java|\.self|\?\))['"]\)|includes\(\s*(?:['"]::['"]|`\$\{\w+\}\.untyped\(`)\))/,
	},
	{
		id: 'try-string-check',
		description: 'string startsWith/includes or THROWING_CODE regex checking for `try ` on emitted Swift code (use `marks.hasTry` / `marks.trackThrows`)',
		regex: /\.(?:startsWith|includes)\(\s*['"]try ['"]\s*\)|\bTHROWING_CODE\b/,
	},
	{
		id: 'runtime-ctor-prefix',
		description: 'prefix/substring matching on emitted `JS*(` / `JSPromise.*(` runtime calls (record a structured `Mark` on `CodeMarks`/`SwiftMarks`)',
		regex: /\.(?:startsWith|includes)\(\s*['"`](?:JSPromise\.\w+\(|JS(?:Array|Set|Map|Object|Record|Match)\()/,
	},
];

/**
 * Pure formatting/lexer utilities that operate on Swift/Kotlin source syntax directly (not semantic fact tracking
 * during translation):
 * - `swift/marks.ts`: `stripNestedTry` (brace-depth-0 redundant `try ` deduplication)
 * - `swift/syntax.ts`: `throwsOutside`, `withoutRedundantImplicit` (kit-gen formatting cleanup), `THROWING_CODE`
 * - `swift/kit-gen.ts` / `kotlin/kit-gen.ts`: post-generation core-kit patches
 */
const ALLOWED_FILES = new Set([
	'swift/marks.ts',
	'swift/syntax.ts',
	'swift/kit-gen.ts',
	'kotlin/kit-gen.ts',
]);

function walk(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true })
		.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
		.flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
}

const failures: string[] = [];
let scanned = 0;

for (const side of ['swift', 'kotlin'] as const) {
	for (const file of walk(join(src, side))) {
		const rel = relative(src, file).split(sep).join('/');
		if (ALLOWED_FILES.has(rel)) continue;
		scanned++;
		const text = readFileSync(file, 'utf8');
		const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
		const commentRanges: [number, number][] = [];
		const collectComments = (n: ts.Node) => {
			for (const r of ts.getLeadingCommentRanges(text, n.pos) ?? []) commentRanges.push([r.pos, r.end]);
			for (const r of ts.getTrailingCommentRanges(text, n.end) ?? []) commentRanges.push([r.pos, r.end]);
			ts.forEachChild(n, collectComments);
		};
		collectComments(sf);
		const lines = text.split('\n');
		let offset = 0;
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			const trimmed = line.trim();
			const start = offset;
			offset += line.length + 1;
			if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
			const inComment = commentRanges.some(([a, b]) => start >= a && start < b);
			if (inComment) continue;
			for (const rule of RULES) {
				if (rule.regex.test(line)) {
					failures.push(`${rel}:${i + 1} [${rule.id}]: ${rule.description}\n    ${trimmed}`);
				}
			}
		}
	}
}

for (const f of failures) console.log(`✗ ${f}`);
console.log(`no-text-matching: ${scanned} backend modules scanned, ${failures.length} failures`);
process.exit(failures.length ? 1 : 0);
