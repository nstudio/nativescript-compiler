import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { translateModules, addInterfaces } from '../../src/swift/app-modules.ts';
import { Translator as KotlinTranslator } from '../../src/kotlin/translator.ts';
import { translateKotlinModules, addKotlinInterfaces } from '../../src/kotlin/app-modules.ts';

function createProgram(files: Record<string, string>): { program: ts.Program; fileNames: string[] } {
	const fileNames = Object.keys(files);
	const opts: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		strict: true,
		noEmit: true,
	};
	const host = ts.createCompilerHost(opts);
	const origGetSourceFile = host.getSourceFile.bind(host);
	host.getSourceFile = (name, lang) => {
		if (name in files) return ts.createSourceFile(name, files[name], lang, true);
		return origGetSourceFile(name, lang);
	};
	host.fileExists = (f) => f in files || ts.sys.fileExists(f);
	host.readFile = (f) => (f in files ? files[f] : ts.sys.readFile(f));
	return { program: ts.createProgram(fileNames, opts, host), fileNames };
}

function compileBoth(source: string) {
	const { program, fileNames } = createProgram({ '/app/main.ts': source });
	const sw = new SwiftTranslator(program.getTypeChecker(), new Map(), program.getSourceFiles());
	const swMods = translateModules(sw, program, fileNames);
	addInterfaces(sw, swMods);
	const swAll = [...swMods.map((m) => m.code), sw.interfacesOutside(new Set(swMods.map((m) => m.file))), sw.shapesCode()].join('\n');

	const kt = new KotlinTranslator(program.getTypeChecker(), new Map(), program.getSourceFiles());
	const ktMods = translateKotlinModules(kt, program, fileNames);
	addKotlinInterfaces(kt, ktMods);
	const ktAll = [...ktMods.map((m) => m.code), kt.emittedExternalInterfaces(new Set(ktMods.map((m) => m.file))), kt.shapesCode()].join('\n');

	return { sw, kt, swAll, ktAll };
}

function extractSwiftShape(code: string, name: string): string {
	const m = new RegExp(`(?:final class|struct) ${name}\\b[\\s\\S]*?\\n\\}`, 'm').exec(code);
	assert.ok(m, `Expected Swift shape ${name} in output`);
	return m[0];
}

function extractSwiftClass(code: string, name: string): string {
	const m = new RegExp(`final class ${name}\\b[\\s\\S]*?\\n\\}`, 'm').exec(code);
	assert.ok(m, `Expected Swift class ${name} in output`);
	return m[0];
}

function extractKotlinClass(code: string, name: string): string {
	const single = new RegExp(`^class ${name}\\([^\\n]*\\)$`, 'm').exec(code);
	if (single) return single[0];
	const block = new RegExp(`^class ${name}\\b[\\s\\S]*?\\n\\}`, 'm').exec(code);
	assert.ok(block, `Expected Kotlin class ${name} in output`);
	return block[0];
}

test('Tier C Value Struct DTO & Tier B Plain DTO: immutable non-identity shapes lower to Swift struct, mutated/identity shapes stay final class', () => {
	const { swAll, ktAll } = compileBoth(`
		interface SpacerVM {
			id: string;
			height: number;
			note?: string;
		}
		interface MutableBox {
			count: number;
		}
		interface IdentNode {
			label: string;
		}
		function makeRows(): SpacerVM[] {
			const rows: SpacerVM[] = [{ id: 'a', height: 12 }, { id: 'b', height: 24, note: 'hi' }];
			rows.push({ id: 'c', height: 36 });
			return rows.filter((r) => r != null && r.height > 10);
		}
		export function totalHeight(): number {
			const rows = makeRows();
			let sum = 0;
			for (const r of rows) sum += r.height;
			const pt = { x: sum, y: 2 };
			const box: MutableBox = { count: 1 };
			box.count += 2;
			const n1: IdentNode = { label: 'a' };
			const n2: IdentNode = { label: 'b' };
			return pt.x + pt.y + box.count + (n1 === n2 ? 1 : 0);
		}
	`);

	const swSpacer = extractSwiftShape(swAll, 'SpacerVM');
	assert.doesNotMatch(swSpacer, /JSDynamic|JSObjectConvertible|subscript\(jsKey|jsKeys|jsOrder|jsWriteJSONFast|jsWriteThrough|nonisolated deinit/);
	assert.match(swSpacer, /^struct SpacerVM \{/);
	assert.match(swSpacer, /let id: String/);
	assert.match(swSpacer, /let height: Double/);
	assert.match(swSpacer, /let note: String\?/);

	const swPt = extractSwiftShape(swAll, 'Object_x_y');
	assert.doesNotMatch(swPt, /JSDynamic|JSObjectConvertible|subscript\(jsKey|nonisolated deinit/);
	assert.match(swPt, /^struct Object_x_y \{/);

	// Mutated DTO and identity-compared DTO stay Tier B `final class` (preserve reference semantics & `===`).
	const swBox = extractSwiftClass(swAll, 'MutableBox');
	assert.doesNotMatch(swBox, /JSDynamic|JSObjectConvertible/);
	assert.match(swBox, /var count: Double/);

	const swIdent = extractSwiftClass(swAll, 'IdentNode');
	assert.doesNotMatch(swIdent, /JSDynamic|JSObjectConvertible/);

	const ktSpacer = extractKotlinClass(ktAll, 'SpacerVM');
	assert.doesNotMatch(ktSpacer, /JSDynamic|companion object|fromJS|jsGet|jsSet|jsKeys|jsOrder|jsWriteJSONFast|jsWriteThrough/);
	assert.match(ktSpacer, /^class SpacerVM\(var id: String, var height: Double, var note: String\? = null\)$/);

	const ktPt = extractKotlinClass(ktAll, 'Object_x_y');
	assert.match(ktPt, /^class Object_x_y\(var x: Double, var y: Double\)$/);
});

test('Tier A Lean JSDynamic: JSON.stringify-escaped non-deserialized shape keeps JSDynamic/fastJSON but strips fromJS, Companion, jsWriteThrough, and jsOrder', () => {
	const { swAll, ktAll } = compileBoth(`
		interface ReportRow {
			id: string;
			total: number;
		}
		export function mutateOther(o: { total: number }) {
			o.total = 99;
		}
		export function serializeRow(): string {
			const row: ReportRow = { id: 'r1', total: 42 };
			return JSON.stringify(row);
		}
	`);

	const swRow = extractSwiftClass(swAll, 'ReportRow');
	assert.match(swRow, /final class ReportRow: JSDynamic/);
	assert.match(swRow, /JSJSONFastSerializable/);
	assert.doesNotMatch(swRow, /JSObjectConvertible|convenience init\(jsObject:|jsSourced|jsWriteThrough|didSet|jsOrder/);

	const ktRow = extractKotlinClass(ktAll, 'ReportRow');
	assert.match(ktRow, /: JSDynamic/);
	assert.match(ktRow, /JSJSONFastSerializable/);
	assert.doesNotMatch(ktRow, /companion object|fun fromJS|jsSourced|jsWriteThrough|jsOrder/);
});

test('Full deserialized shape and nested field propagation keep fromJS/init(jsObject:) on both outer and inner shapes', () => {
	const { swAll, ktAll } = compileBoth(`
		interface InnerItem {
			code: string;
		}
		interface ApiPayload {
			id: string;
			inner: InnerItem;
		}
		export function parse(raw: string): ApiPayload {
			return JSON.parse(raw) as ApiPayload;
		}
	`);

	for (const name of ['ApiPayload', 'InnerItem']) {
		const swCls = extractSwiftClass(swAll, name);
		assert.match(swCls, /JSObjectConvertible/);
		assert.match(swCls, /convenience init\(jsObject:/);

		const ktCls = extractKotlinClass(ktAll, name);
		assert.match(ktCls, /companion object/);
		assert.match(ktCls, /fun fromJS\(/);
	}
});

test('Escape safety: dynamic operations, JSDynamic class fields, array.join, template strings, generic calls, and reordered literals preserve JSDynamic', () => {
	const { swAll, ktAll } = compileBoth(`
		interface DelShape { a: number; b?: number; }
		interface InShape { a: number; }
		interface SpreadShape { a: number; }
		interface JoinShape { a: number; }
		interface TplShape { a: number; }
		interface ClassFieldShape { a: number; }
		interface GenericShape { a: number; }
		interface ReorderedShape { a: number; b: number; }
		interface OuterJson { nested: NestedJson; }
		interface NestedJson { v: number; }

		class Service {
			cached: ClassFieldShape = { a: 1 };
		}
		function identity<T>(v: T): T { return v; }

		export function exercise(): string {
			const d: DelShape = { a: 1, b: 2 };
			delete d.b;
			const i: InShape = { a: 1 };
			const has = 'a' in i;
			const sp: SpreadShape = { a: 1 };
			const merged = { ...sp, z: 2 };
			const arr: JoinShape[] = [{ a: 1 }];
			const joined = arr.join(',');
			const tp: TplShape = { a: 1 };
			const str = \`\${tp}\`;
			const svc = new Service();
			const g = identity<GenericShape>({ a: 1 });
			const re: ReorderedShape = { b: 2, a: 1 };
			const oj: OuterJson = { nested: { v: 7 } };
			return [has, merged.z, joined, str, svc.cached.a, g.a, re.a, JSON.stringify(oj)].join('|');
		}
	`);

	for (const name of ['DelShape', 'InShape', 'SpreadShape', 'JoinShape', 'TplShape', 'ClassFieldShape', 'GenericShape', 'ReorderedShape', 'OuterJson', 'NestedJson']) {
		const swCls = extractSwiftClass(swAll, name);
		assert.match(swCls, /JSDynamic/, `Swift ${name} must remain JSDynamic`);
		const ktCls = extractKotlinClass(ktAll, name);
		assert.match(ktCls, /JSDynamic/, `Kotlin ${name} must remain JSDynamic`);
	}
	assert.match(extractSwiftClass(swAll, 'ReorderedShape'), /jsOrder/);
	assert.match(extractKotlinClass(ktAll, 'ReorderedShape'), /jsOrder/);
	assert.match(extractSwiftClass(swAll, 'NestedJson'), /convenience init\(jsObject:/);
	assert.match(extractKotlinClass(ktAll, 'NestedJson'), /fun fromJS\(/);
	assert.match(extractSwiftClass(swAll, 'GenericShape'), /JSObjectConvertible/);
	assert.match(extractKotlinClass(ktAll, 'GenericShape'), /fun fromJS\(/);
});

test('Regression: interface emission never loses optional fields when interfaceFieldsCache was queried via a narrowed/subset expression', () => {
	const { swAll, ktAll } = compileBoth(`
		export interface RequirementItem {
			label: string;
			image?: string;
		}
		export function render(item: RequirementItem, raw: any): string {
			const subset: RequirementItem = { label: 'only' };
			const a = (subset as RequirementItem).label;
			const b = item.image ?? '';
			const c = (raw as RequirementItem).image ?? '';
			return a + b + c;
		}
	`);
	const swCls = extractSwiftClass(swAll, 'RequirementItem');
	assert.match(swCls, /var label: String/, `Swift RequirementItem must keep label:\n${swCls}`);
	assert.match(swCls, /var image: String\?/, `Swift RequirementItem must keep image?:\n${swCls}`);
	const ktCls = extractKotlinClass(ktAll, 'RequirementItem');
	assert.match(ktCls, /label: String/, `Kotlin RequirementItem must keep label:\n${ktCls}`);
	assert.match(ktCls, /image: String\?/, `Kotlin RequirementItem must keep image?:\n${ktCls}`);
});

test('Regression: Array.isArray(shape.field) and noted-field dynamic reads preserve JSDynamic on owner shape', () => {
	const { swAll, ktAll } = compileBoth(`
		export interface ReactionDoc {
			likes?: string[];
		}
		export interface SurveyPage {
			id: string;
			show_if?: { rule: string } | null;
		}
		function evalRule(cond: any): boolean { return Boolean(cond); }
		export function check(doc: ReactionDoc, page: SurveyPage): number {
			const empty: SurveyPage = { id: 'p0', show_if: null };
			const arr = Array.isArray(doc.likes) ? doc.likes : [];
			const ok = evalRule(page.show_if) || evalRule(empty.show_if);
			return arr.length + (ok ? 1 : 0);
		}
	`);
	for (const name of ['ReactionDoc', 'SurveyPage']) {
		assert.match(extractSwiftClass(swAll, name), /JSDynamic/, `Swift ${name} must stay JSDynamic`);
		assert.match(extractKotlinClass(ktAll, name), /JSDynamic/, `Kotlin ${name} must stay JSDynamic`);
	}
});

test('Regression: nulledEntry field read on typed optional shape preserves JSDynamic in Kotlin and Swift', () => {
	const { swAll, ktAll } = compileBoth(`
		export interface CondRule { match: string; }
		export interface LogicPage { id: string; show_if?: CondRule | null; }
		function evalRule(cond: CondRule | null | undefined): boolean { return cond != null && cond.match === 'any'; }
		export function walk(pages: LogicPage[]): number {
			const seeded: LogicPage = { id: 'p0', show_if: null };
			let i = 0;
			while (i < pages.length && pages[i].show_if != null && !evalRule(pages[i].show_if)) i++;
			return evalRule(seeded.show_if) ? i + 1 : i;
		}
	`);
	assert.match(extractSwiftClass(swAll, 'LogicPage'), /JSDynamic/, `Swift LogicPage must stay JSDynamic`);
	assert.match(extractKotlinClass(ktAll, 'LogicPage'), /JSDynamic/, `Kotlin LogicPage must stay JSDynamic`);
});

test('Regression: FunctionCell-referenced shapes and iterator-protocol return shapes keep init(jsObject:)/fromJS', () => {
	const { swAll, ktAll } = compileBoth(`
		export function iterStep(raw: any): boolean {
			const next: () => { value: number; done: boolean } = raw;
			return next().done;
		}
		export function makeCustomIter(): boolean {
			const it = {
				next(): { item: string; done: boolean } {
					return { item: 'x', done: true };
				},
			};
			return it.next().done;
		}
	`);
	for (const name of ['Object_value_done', 'Object_item_done']) {
		const swCls = extractSwiftClass(swAll, name);
		assert.match(swCls, /JSDynamic/, `Swift ${name} must stay JSDynamic:\n${swCls}`);
		assert.match(swCls, /convenience init\(jsObject:/, `Swift ${name} must keep convenience init(jsObject:):\n${swCls}`);
		const ktCls = extractKotlinClass(ktAll, name);
		assert.match(ktCls, /fun fromJS\(/, `Kotlin ${name} must keep fromJS:\n${ktCls}`);
	}
});

test('Regression: heterogeneous unions, mixed JSON arrays, overloaded any impls, inferred generics, replacers, destructuring defaults/rest, and this-methods preserve JSDynamic', () => {
	const { swAll, ktAll } = compileBoth(`
		interface OverloadedOpts { label?: string; }
		function overloaded(v: number, opts?: OverloadedOpts): string;
		function overloaded(v: any, opts: any): string { return String(v) + (opts?.label ?? ''); }

		interface GenericItem { id: number; }
		function sumIds<T extends { id: number }>(items: T[]): number { return items.reduce((a, b) => a + b.id, 0); }

		interface ThisCounter { n: number; bump(this: ThisCounter, by: number): number; }

		export function runAll(): string {
			const s1 = overloaded(7, { label: 'num' });
			const s2 = sumIds([{ id: 2 }, { id: 5 }]);
			const nested = { a: [1, { b: [] as number[] }, {}] };
			const j1 = JSON.stringify(nested);
			const j2 = JSON.stringify({ x: 1 }, (_k, v) => (typeof v === 'number' ? { wrapped: v } : v));
			const c: ThisCounter = { n: 1, bump(by) { this.n += by; return this.n; } };
			const [{ dx } = { dx: 44 }] = [] as any[];
			const src = { p1: 1, p2: 2 };
			const { p1, ...rest } = src;
			return [s1, s2, j1, j2, c.bump(2), dx, p1, JSON.stringify(rest)].join('|');
		}
	`);
	for (const name of ['OverloadedOpts', 'ThisCounter', 'Object_id', 'Object_b', 'Object_wrapped', 'Object_dx', 'Object_p1_p2']) {
		assert.match(extractSwiftClass(swAll, name), /JSDynamic/, `Swift ${name} must stay JSDynamic`);
		assert.match(extractKotlinClass(ktAll, name), /JSDynamic/, `Kotlin ${name} must stay JSDynamic`);
	}
});
