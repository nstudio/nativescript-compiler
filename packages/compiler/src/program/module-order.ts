// The order a program's modules evaluate in, as JavaScript runs them: each module after the modules it imports.
import { basename } from 'node:path';
import ts from 'typescript';

/**
 * Post-order over imports, starting from `entries` (files evaluated first, as
 * a bundle's entry is, whether or not they are among `files`), then each file
 * in `files`. An import the emit drops (`import type`, or bindings used only
 * as types) evaluates nothing.
 */
export function evaluationOrder(program: ts.Program, files: string[], resolvedBy?: (containing: string, specifier: string) => string | undefined, entries: string[] = []): string[] {
	const wanted = new Set(files);
	const seen = new Set<string>();
	const order: string[] = [];
	const visit = (file: string) => {
		if (seen.has(file)) return;
		seen.add(file);
		for (const resolved of importedFiles(program, file, resolvedBy, entries.length > 0)) {
			// A module that only re-exports (a plugin's index) is passed through to the modules it imports.
			if (wanted.has(resolved) || !(program.getSourceFile(resolved) ?? parsed(program, resolved, entries.length > 0))?.isDeclarationFile) visit(resolved);
		}
		if (wanted.has(file)) order.push(file);
	};
	for (const f of [...entries, ...files]) visit(f);
	return order;
}

/**
 * The files of `files` that evaluating `file` evaluates first: its imports that the
 * emit keeps, each passed through to what it imports when it is not among `files`
 * itself (a barrel). What runs a module's top level runs these modules' first.
 */
export function evaluatedImports(program: ts.Program, file: string, files: ReadonlySet<string>, resolvedBy?: (containing: string, specifier: string) => string | undefined, dynamic?: boolean): string[] {
	const found = new Set<string>();
	const seen = new Set<string>([file]);
	const visit = (from: string) => {
		for (const resolved of importedFiles(program, from, resolvedBy, false, from === file ? dynamic : false)) {
			if (seen.has(resolved)) continue;
			seen.add(resolved);
			if (files.has(resolved)) found.add(resolved);
			else if (!program.getSourceFile(resolved)?.isDeclarationFile) visit(resolved);
		}
	};
	visit(file);
	return [...found];
}

function parsed(program: ts.Program, file: string, outside: boolean): ts.SourceFile | undefined {
	return program.getSourceFile(file) ?? (outside && ts.sys.fileExists(file) ? ts.createSourceFile(file, ts.sys.readFile(file)!, ts.ScriptTarget.Latest, true) : undefined);
}

/**
 * The files a file's imports and re-exports resolve to, leaving out those the emit drops (`import type`, bindings used only as types).
 * `dynamic`: true for only the imports that stand for `await import(…)` (the names the build imports them under,
 * `__import0_runAll`), false for only the others; left out, every import.
 */
function importedFiles(program: ts.Program, file: string, resolvedBy: ((containing: string, specifier: string) => string | undefined) | undefined, outside: boolean, dynamic?: boolean): string[] {
	const sf = parsed(program, file, outside);
	if (!sf) return [];
	const values = valueNames(sf);
	const out: string[] = [];
	for (const st of sf.statements) {
		if (!ts.isImportDeclaration(st) && !(ts.isExportDeclaration(st) && st.moduleSpecifier)) continue;
		if (elided(st, values)) continue;
		if (dynamic !== undefined && isDynamicImport(st) !== dynamic) continue;
		const spec = (st.moduleSpecifier as ts.StringLiteral).text;
		// As the program resolved it (a plugin's import reaches its source), else as TypeScript would.
		const resolved = resolvedBy?.(file, spec) ?? ts.resolveModuleName(spec, file, program.getCompilerOptions(), ts.sys).resolvedModule?.resolvedFileName ?? (program as any).getResolvedModule?.(sf, spec, undefined)?.resolvedModule?.resolvedFileName;
		if (resolved) out.push(resolved);
	}
	return out;
}

/** The names a file reads as values, outside its imports and its types. */
function valueNames(sf: ts.SourceFile): Set<string> {
	const names = new Set<string>();
	const walk = (n: ts.Node) => {
		// A class's base (`class Color extends ColorBase`) is evaluated, though TypeScript's nodes count it among type nodes.
		if (ts.isExpressionWithTypeArguments(n) && ts.isHeritageClause(n.parent) && n.parent.token === ts.SyntaxKind.ExtendsKeyword && ts.isClassLike(n.parent.parent)) return walk(n.expression);
		if (ts.isImportDeclaration(n) || ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
		if (ts.isHeritageClause(n) && n.token === ts.SyntaxKind.ImplementsKeyword) return;
		if (ts.isIdentifier(n)) names.add(n.text);
		ts.forEachChild(n, walk);
	};
	walk(sf);
	return names;
}

/** An import or re-export TypeScript's emit leaves out. */
function elided(st: ts.ImportDeclaration | ts.ExportDeclaration, values: Set<string>): boolean {
	if (ts.isExportDeclaration(st)) return st.isTypeOnly || (!!st.exportClause && ts.isNamedExports(st.exportClause) && st.exportClause.elements.length > 0 && st.exportClause.elements.every((e) => e.isTypeOnly));
	const clause = st.importClause;
	if (!clause) return false;
	if (clause.isTypeOnly) return true;
	const bound: string[] = [];
	if (clause.name) bound.push(clause.name.text);
	const nb = clause.namedBindings;
	if (nb && ts.isNamespaceImport(nb)) bound.push(nb.name.text);
	if (nb && ts.isNamedImports(nb)) for (const e of nb.elements) if (!e.isTypeOnly) bound.push(e.name.text);
	return !bound.some((b) => values.has(b));
}

/** An import the build adds for `await import(…)`: each name it imports under `__import<n>_`. */
function isDynamicImport(st: ts.Statement): boolean {
	const named = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : undefined;
	return !!named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((el) => /^__import\d+_/.test(el.name.text));
}

/**
 * The modules only `await import(…)` reaches, each with what running it runs first (itself and the modules only
 * `await import(…)` reaches that it imports). The module registry (`__app_modules`) imports every module to name its
 * exports, as the bundle's does without running them: it is no importer here.
 */
export function importedLazily(program: ts.Program, files: string[], resolved?: (containing: string, specifier: string) => string | undefined): Map<string, Set<string>> {
	const all = new Set(files);
	const registry = (f: string) => basename(f) === '__app_modules.ts';
	const statics = new Map(files.map((f) => [f, registry(f) ? [] : evaluatedImports(program, f, all, resolved, false)]));
	const targets = new Set(files.flatMap((f) => evaluatedImports(program, f, all, resolved, true)));
	if (!targets.size) return new Map();
	const imported = new Set([...statics.values()].flat());
	const closure = (roots: string[]) => {
		const seen = new Set<string>();
		const visit = (f: string) => {
			if (seen.has(f)) return;
			seen.add(f);
			for (const g of statics.get(f) ?? []) visit(g);
		};
		roots.forEach(visit);
		return seen;
	};
	const eager = closure(files.filter((f) => !imported.has(f) && !targets.has(f)));
	const lazy = [...closure([...targets])].filter((f) => !eager.has(f));
	return new Map(lazy.map((f) => [f, new Set([...closure([f])].filter((g) => !eager.has(g)))]));
}

/** The module `{ a: __import0_a, … }` reads the names of (the build's rewrite of `await import(…)`), or null. */
export function dynamicImportModule(arg: ts.Expression | undefined, checker: ts.TypeChecker): string | null {
	if (!arg || !ts.isObjectLiteralExpression(arg) || !arg.properties.length) return null;
	const files = arg.properties.map((p) => {
		if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.initializer) || !/^__import\d+_/.test(p.initializer.text)) return null;
		const sym = checker.getSymbolAtLocation(p.initializer);
		const target = sym && sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
		return target?.declarations?.[0]?.getSourceFile().fileName ?? null;
	});
	return files.every((f) => f && f === files[0]) ? files[0] : null;
}

/** Entries of `__nsRegisterAppModules({ "path": { Export, ... } })`, each with its resolved source file. */
export function appModuleRegistrations(callee: ts.Expression, arg: ts.Expression | undefined, checker: ts.TypeChecker): { prop: ts.PropertyAssignment; key: string; file: string | null }[] | null {
	if (!ts.isIdentifier(callee) || callee.text !== '__nsRegisterAppModules' || !arg || !ts.isObjectLiteralExpression(arg)) return null;
	return arg.properties.filter(ts.isPropertyAssignment).map((p) => {
		const first = ts.isObjectLiteralExpression(p.initializer) ? p.initializer.properties.find((x): x is ts.PropertyAssignment | ts.ShorthandPropertyAssignment => ts.isPropertyAssignment(x) || ts.isShorthandPropertyAssignment(x)) : undefined;
		const ref = !first
			? undefined
			: ts.isShorthandPropertyAssignment(first)
				? first.name
				: ts.isIdentifier(first.initializer)
					? first.initializer
					: ts.isCallExpression(first.initializer) && ts.isArrowFunction(first.initializer.arguments[0]) && ts.isNewExpression(first.initializer.arguments[0].body)
						? first.initializer.arguments[0].body.expression
						: undefined;
		const sym = ref && ts.isIdentifier(ref) ? (ts.isShorthandPropertyAssignment(first!) ? checker.getShorthandAssignmentValueSymbol(first) : checker.getSymbolAtLocation(ref)) : undefined;
		const file = (sym && sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym)?.declarations?.[0]?.getSourceFile().fileName ?? null;
		const key = ts.isStringLiteralLike(p.name) || ts.isNumericLiteral(p.name) || ts.isIdentifier(p.name) ? p.name.text : p.name.getText();
		return { prop: p, key, file };
	});
}
