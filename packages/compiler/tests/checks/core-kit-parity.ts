// Automated parity audit: verifies every exported @nativescript/core .d.ts class method, static method, and
// top-level function against both kit-apple and kit-android so arity/nullability drift never slips into releases.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { kitIndex, kitMember, platformClass, KIT_GLOBALS, type KitMember, type KitType } from '../../src/kit/kit-index.ts';
import { kotlinKitIndex, KIT, TOP_LEVEL } from '../../src/kotlin/core-index.ts';
import { splitTopLevel } from '../../src/kotlin/syntax.ts';
import { KIT_ANDROID, KIT_APPLE } from '../../src/driver/paths.ts';

const here = dirname(fileURLToPath(import.meta.url));
const coreDts = resolve(here, '..', 'node_modules', '@nativescript', 'core', 'index.d.ts');
const ktGen = join(KIT_ANDROID, 'generated', 'kotlin', 'org', 'nativescript', 'kit');
const swManifest = join(KIT_APPLE, 'Sources', 'NativeScriptKit', 'Core', 'kit-index.json');

if (!existsSync(coreDts)) {
	console.log('core-kit-parity: skipped (tests/node_modules/@nativescript/core not installed)');
	process.exit(0);
}

const hasKt = existsSync(ktGen);
const hasSw = existsSync(swManifest);
if (!hasKt && !hasSw) {
	console.log('core-kit-parity: skipped (no generated kits present)');
	process.exit(0);
}

const ktIdx = hasKt ? kotlinKitIndex([KIT, ktGen]) : null;
const swIdx = hasSw ? kitIndex(join(KIT_APPLE, 'Sources', 'NativeScriptKit'), undefined) : null;

const program = ts.createProgram([coreDts], {
	target: ts.ScriptTarget.ES2022,
	module: ts.ModuleKind.ESNext,
	moduleResolution: ts.ModuleResolutionKind.Bundler,
	skipLibCheck: true,
});
const checker = program.getTypeChecker();
const sf = program.getSourceFile(coreDts);
assert.ok(sf, `missing ${coreDts}`);

const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(sf)!);
const failures: string[] = [];
let checkedMethods = 0;

function minRequiredDtsParams(sigs: readonly ts.Signature[]): number {
	return Math.min(
		...sigs.map(
			(s) =>
				s.getParameters().filter((p) => {
					const d = p.valueDeclaration;
					return !(d && ts.isParameter(d) && (d.dotDotDotToken || d.questionToken || d.initializer));
				}).length,
		),
	);
}

function hasRestDtsParam(sigs: readonly ts.Signature[]): boolean {
	return sigs.some((s) => s.getParameters().some((p) => !!p.valueDeclaration && ts.isParameter(p.valueDeclaration) && !!p.valueDeclaration.dotDotDotToken));
}

function checkMember(backend: 'kotlin' | 'swift', label: string, m: KitMember | null, sigs: readonly ts.Signature[]): void {
	if (!m || m.kind !== 'func') return;
	checkedMethods++;
	const rawParams = (m.params ?? '').trim();
	if (!rawParams) return;
	const params = splitTopLevel(rawParams).map((p) => p.trim());
	// Single-param rest adapter (`args: JSArray<Any?>` or `pseudoClasses: JSArray<String>`).
	if (params.length === 1 && /JSArray<.*>/.test(params[0]) && hasRestDtsParam(sigs)) return;
	const minReq = minRequiredDtsParams(sigs);
	if (params.length <= minReq) return;
	const trailing = params.slice(minReq);
	for (const p of trailing) {
		if (p.includes('=')) continue;
		if (backend === 'kotlin' && (p.startsWith('vararg ') || p.endsWith('?'))) continue;
		if (backend === 'swift' && /[?!]$/.test(p)) continue;
		failures.push(`${backend}: ${label} requires non-nullable parameter '${p}' beyond .d.ts minimum arity (${minReq})`);
	}
}

function checkIndex(backend: 'kotlin' | 'swift', idx: Map<string, KitType>): void {
	const platform = backend === 'kotlin' ? 'android' : 'ios';
	const globals = backend === 'kotlin' ? TOP_LEVEL : KIT_GLOBALS;
	for (const rawSym of exports) {
		const sym = rawSym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(rawSym) : rawSym;
		const decl = sym.valueDeclaration ?? sym.declarations?.[0];
		if (!decl) continue;
		if (sym.flags & ts.SymbolFlags.Function) {
			const sigs = checker.getTypeOfSymbolAtLocation(sym, decl).getCallSignatures();
			if (sigs.length) checkMember(backend, sym.name, kitMember(idx, globals, sym.name), sigs);
		}
		if (sym.flags & ts.SymbolFlags.Class) {
			const clsName = platformClass(idx, sym.name, platform);
			if (!idx.has(clsName)) continue;
			const instType = checker.getDeclaredTypeOfSymbol(sym);
			for (const prop of instType.getProperties()) {
				if (prop.name.startsWith('_')) continue;
				const pdecl = prop.valueDeclaration ?? prop.declarations?.[0];
				if (!pdecl) continue;
				const sigs = checker.getTypeOfSymbolAtLocation(prop, pdecl).getCallSignatures();
				if (sigs.length) checkMember(backend, `${sym.name}.${prop.name}`, kitMember(idx, clsName, prop.name), sigs);
			}
			const statType = checker.getTypeOfSymbolAtLocation(sym, decl);
			for (const prop of statType.getProperties()) {
				if (prop.name.startsWith('_') || prop.name === 'prototype') continue;
				const pdecl = prop.valueDeclaration ?? prop.declarations?.[0];
				if (!pdecl) continue;
				const sigs = checker.getTypeOfSymbolAtLocation(prop, pdecl).getCallSignatures();
				if (sigs.length) {
					const m = kitMember(idx, clsName, prop.name);
					if (m?.static) checkMember(backend, `${sym.name}.${prop.name} (static)`, m, sigs);
				}
			}
		}
	}
}

if (ktIdx) checkIndex('kotlin', ktIdx);
if (swIdx) checkIndex('swift', swIdx);

if (failures.length) {
	console.error(`core-kit-parity: ${failures.length} mismatch(es) across ${checkedMethods} checked methods:\n${failures.map((f) => `  - ${f}`).join('\n')}`);
	process.exit(1);
}
console.log(`core-kit-parity: ${checkedMethods} core .d.ts methods verified against ${[ktIdx ? 'kit-android' : '', swIdx ? 'kit-apple' : ''].filter(Boolean).join(' + ')}, 0 failures`);
