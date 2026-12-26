import { basename } from 'node:path';
import ts from 'typescript';
import type { Translator } from './translator.ts';
import { evaluationOrder } from '../program/module-order.ts';
import { addModuleInterfaces, registerExternalInterfaceDecls } from '../semantics/shapes.ts';
import { ensureTranslatorShapeUsage, type ShapeCodeScanCallbacks } from '../semantics/shape-usage.ts';

const SWIFT_CONVERTING_GENERICS = /\b(?:JSPromise|JSMap|JSSet|JSWeakMap|JSWeakSet|JSIterator|JSAsyncIterator|JSGenerator|JSAsyncGenerator|JSNullish|JSPromiseWithResolvers)\s*<([^>\n]+)>/g;

function scanSwiftShapeCode(code: string, cb: ShapeCodeScanCallbacks): void {
	for (const m of code.matchAll(/\b([A-Za-z_]\w*)\s*\(\s*jsObject:/g)) cb.addDeser(m[1]);
	for (const m of code.matchAll(/\b([A-Za-z_]\w*)\.jsView\s*\(/g)) cb.addDeser(m[1]);
	for (const m of code.matchAll(/\b([A-Za-z_]\w*)\.self\b/g)) cb.addDeser(m[1]);
	for (const m of code.matchAll(/\b([A-Za-z_]\w*)\s*\([^)\n]*\bjsOrder:/g)) cb.addOrdered(m[1]);
	for (const m of code.matchAll(/\b([A-Za-z_]\w*)\s*\([^)\n]*\bjs(?:Nulls|Unset):/g)) cb.addNoted(m[1]);
	for (const m of code.matchAll(SWIFT_CONVERTING_GENERICS)) for (const s of cb.referencedShapes(m[1])) cb.addDeser(s);
	for (const m of code.matchAll(/\bJSArray\s*<([^>\n]+)>/g)) for (const s of cb.referencedShapes(m[1])) cb.addArrayElementDeserIfDynamic(s);
}

export interface TranslatedModule {
	file: string;
	/** The Swift file's name, without the extension. */
	name: string;
	code: string;
	/** The function running the module's top-level statements, if it has any. */
	init: string | null;
	/** Whether `init` throws, so callers abort dependent importers and report once at entry. */
	initThrows: boolean;
}

/**
 * The app's plain modules as Swift, in the order JavaScript evaluates them
 * (each module after the modules it imports). Top-level statements with
 * effects become an init function per module: Swift initializes globals
 * lazily, so they run from the entry point in that order instead.
 */
export function translateModules(translator: Translator, program: ts.Program, files: string[], resolved?: (containing: string, specifier: string) => string | undefined): TranslatedModule[] {
	const ordered = evaluationOrder(program, files, resolved);
	const used = new Set<string>();
	const out: TranslatedModule[] = [];
	for (const file of ordered) {
		const sf = program.getSourceFile(file)!;
		let name = basename(file)
			.replace(/\.(tsx?|m?js)$/, '')
			.replace(/\W/g, '_');
		while (used.has(name.toLowerCase())) name += '_';
		used.add(name.toLowerCase());
		let code = '',
			init: string[] = [];
		try {
			({ code, init } = translator.module(sf));
		} catch (e) {
			if (!translator.errors) throw e;
			translator.errors.push((e as Error).message);
		}
		const initName = init.length ? `__init_${name}` : null;
		const initThrows = init.some((l) => /\b(try|throw)\b/.test(l));
		const initCode = initName ? `\n\nfunc ${initName}()${initThrows ? ' throws' : ''} {\n${init.join('\n')}\n}\n` : '';
		out.push({ file, name, code: code + initCode, init: initName, initThrows });
	}
	return out;
}

/** Interfaces become classes once everything that might use them is translated (modules and components). */
export function addInterfaces(translator: Translator, modules: TranslatedModule[], extraCode: readonly string[] = []) {
	const emittedFiles = new Set(modules.map((m) => m.file));
	const decls = () => (translator.usedInterfaces.size ? [...translator.facts.interfaceDecls(), ...translator.usedInterfaces] : translator.facts.interfaceDecls());
	for (const fnType of translator.functionCells.keys()) {
		translator.shapeDynamicTypes.add(fnType);
		translator.shapeDeserializedTypes.add(fnType);
	}
	ensureTranslatorShapeUsage(
		translator,
		modules.map((m) => m.code),
		[...extraCode, ...translator.extendedClasses, ...translator.globalAliases.values()],
		() => registerExternalInterfaceDecls(decls, emittedFiles, translator.interfaces, (d, s) => translator.topName(d, s), translator.checker, (name, file, d, m) => translator.registerInterface(name, file, ts.isInterfaceDeclaration(d) ? translator.interfaceMembers(d) : m)),
		scanSwiftShapeCode,
		{ ordered: translator.shapeOrdered, noted: translator.shapeNoted, dynamicTypes: translator.shapeDynamicTypes, deserializedTypes: translator.shapeDeserializedTypes, flowTypes: translator.shapeFlowTypes },
		(name, fields) => translator.namesKitType(name) || translator.shapeProtocols(fields as never).length > 0,
	);
	addModuleInterfaces(translator, modules);
}
