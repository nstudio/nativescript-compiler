import ts from 'typescript';
import { relative } from 'node:path';
import { installedPackageDir } from '../adapters/framework.ts';
import { packageOf } from '../plugins/resolve.ts';

/** A bare import of a compiled file whose package the build found no module of to compile. */
export interface UnfoundImport {
	file: string;
	specifier: string;
}

/**
 * The packages compiled files import values from that the build compiles no module of, one line each: TypeScript may
 * still type them from declarations it finds (an `@types` package, a copy the bundler would not load), but no code of
 * theirs is translated. An import read only as types needs no module.
 */
export function unfoundPackages(program: ts.Program, imports: Iterable<UnfoundImport>, compiled: ReadonlySet<string>, app: string | null): string[] {
	const checker = program.getTypeChecker();
	const lines = new Map<string, string>();
	for (const { file, specifier } of imports) {
		const pkg = packageOf(specifier);
		if (lines.has(pkg) || !compiled.has(file)) continue;
		const sf = program.getSourceFile(file);
		const reads = sf?.statements.some((st) => ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text === specifier && importsValue(st, checker));
		if (!reads) continue;
		const at = shown(file, app);
		const dir = app ? installedPackageDir(app, pkg) : undefined;
		lines.set(pkg, dir ? `${pkg}: ${at} imports it, but the copy at ${dir} has no JavaScript entry the build finds (main, module or exports)` : `${pkg}: ${at} imports it, but no copy is installed in the node_modules of ${app ?? 'the app'} or of a folder above it, where Node resolves it from`);
	}
	return [...lines.values()];
}

/** A file as an error names it: below its package's folder (`pkg/src/x.ts`) when installed, else below the app's. */
function shown(file: string, app: string | null): string {
	const installed = file.lastIndexOf('/node_modules/');
	if (installed >= 0) return file.slice(installed + '/node_modules/'.length);
	return app ? relative(app, file) : file;
}

/** Whether a file reads a value an import declaration binds, or the declaration runs the module for its effects (`import 'x'`). */
export function importsValue(decl: ts.ImportDeclaration, checker: ts.TypeChecker): boolean {
	const clause = decl.importClause;
	if (!clause) return true;
	if (clause.isTypeOnly) return false;
	const names: ts.Identifier[] = clause.name ? [clause.name] : [];
	const bindings = clause.namedBindings;
	if (bindings && ts.isNamespaceImport(bindings)) names.push(bindings.name);
	else if (bindings) names.push(...bindings.elements.filter((e) => !e.isTypeOnly).map((e) => e.name));
	const symbols = new Set(names.map((n) => checker.getSymbolAtLocation(n)).filter((s): s is ts.Symbol => !!s));
	if (!symbols.size) return false;
	const symbolOf = (id: ts.Identifier): ts.Symbol | undefined => {
		const p = id.parent;
		if (ts.isShorthandPropertyAssignment(p) && p.name === id) return checker.getShorthandAssignmentValueSymbol(p);
		if (ts.isExportSpecifier(p)) return p.isTypeOnly || p.parent.parent.isTypeOnly ? undefined : checker.getExportSpecifierLocalTargetSymbol(p);
		return checker.getSymbolAtLocation(id);
	};
	let found = false;
	const visit = (n: ts.Node): void => {
		if (found || n === decl) return;
		if (ts.isIdentifier(n)) {
			const s = symbolOf(n);
			if (s && symbols.has(s) && !readAsType(n)) found = true;
		}
		ts.forEachChild(n, visit);
	};
	visit(decl.getSourceFile());
	return found;
}

/** Whether a name is read as a type only, as emit drops it: in a type, an interface, a type alias, or an `implements` clause (a class's `extends` reads the value). */
function readAsType(id: ts.Node): boolean {
	for (let n = id; n.parent; n = n.parent) {
		const p = n.parent;
		if (ts.isExpressionWithTypeArguments(p)) {
			if (ts.isHeritageClause(p.parent) && p.parent.token === ts.SyntaxKind.ExtendsKeyword && ts.isClassLike(p.parent.parent)) continue;
			return true;
		}
		if (ts.isTypeNode(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p)) return true;
	}
	return false;
}
