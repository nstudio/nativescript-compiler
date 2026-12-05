import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator as SwiftTranslator } from '../src/swift/translator.ts';
import { createProgram, nodeModules } from '../src/program/program.ts';
import { collectProperties } from '../src/program/properties.ts';
import { SourceLines } from '../src/program/source-lines.ts';

const modulesDir = nodeModules(import.meta.dirname);

function translateSwift(
	files: Record<string, string>,
	opts: { lenient?: boolean; lenientApp?: boolean; pluginFiles?: string[] } = {},
): { code: string; translator: SwiftTranslator; program: ts.Program } {
	const root = '/virtual-ios-qual';
	const virtual = new Map<string, string>();
	const roots: string[] = [];
	for (const [rel, text] of Object.entries(files)) {
		const abs = rel.startsWith('/') ? rel : `${root}/${rel}`;
		virtual.set(abs, text);
		if (!abs.endsWith('.d.ts')) roots.push(abs);
	}
	const decls = [...virtual.keys()].filter((k) => k.endsWith('.d.ts'));
	const nonStrict = !!(opts.lenient || opts.lenientApp);
	const prog = createProgram(roots, virtual, 'ios', modulesDir, undefined, decls, {}, nonStrict ? { strict: false, strictNullChecks: false } : { strict: true }, undefined, nonStrict);
	const translator = new SwiftTranslator(prog.checker, new Map(), prog.files, {
		pluginFiles: opts.pluginFiles ?? [],
		lenient: !!opts.lenient,
		lenientApp: !!opts.lenientApp,
		properties: collectProperties(prog.checker, prog.files),
	});
	const out = prog.files
		.filter((sf) => !sf.isDeclarationFile)
		.map((sf) => translator.module(sf).code)
		.join('\n');
	return { code: out, translator, program: prog.program };
}

test('instanceof on untyped globals / native Apple classes never folds to constant true', () => {
	const { code } = translateSwift(
		{
			'socket.ts': `
declare var NSNull: any;
declare var NSArray: any;
declare var NSDictionary: any;
export function deserialize(data: any): any {
  if (data instanceof NSNull) return null;
  if (data instanceof NSArray) return [];
  if (data instanceof NSDictionary) return {};
  return data;
}
export function isDyn(x: any, ctor: any): boolean {
  return x instanceof ctor;
}
`,
		},
		{ lenient: true },
	);
	assert.ok(code.includes('is NSNull'), `expected NSNull type check:\n${code}`);
	assert.ok(code.includes('is NSArray'), `expected NSArray type check (must not be dead-code eliminated):\n${code}`);
	assert.ok(code.includes('is NSDictionary'), `expected NSDictionary type check:\n${code}`);
	assert.ok(code.includes('jsInstanceOf('), `expected dynamic jsInstanceOf for unknown ctor:\n${code}`);
});

test('lenientApp object-shape destructuring preserves IUO array fields without nil force-unwrap', () => {
	const { code } = translateSwift(
		{
			'reducer.ts': `
export interface Item { id: string; }
export interface State { items: Item[]; loaded: boolean; }
export function reduce(action: { items: Item[]; type: string }): State {
  const { items } = action;
  return { items, loaded: true };
}
`,
		},
		{ lenientApp: true },
	);
	assert.ok(/let items: JSArray<Item>! = \w+\.items/.test(code), `expected IUO JSArray<Item>! binding:\n${code}`);
});

test('optional-chained JSRecord indexing keeps optional chaining without force-unwrap', () => {
	const { code } = translateSwift(
		{
			'storage.ts': `
export function readStatus(data: Record<string, Record<string, Record<string, boolean>>> | null, day: string, id: string, key: string): boolean {
  return !!data?.[day]?.[id]?.[key];
}
`,
		},
		{ lenientApp: true },
	);
	assert.ok(!code.includes(']!['), `must not force-unwrap intermediate JSRecord chain links:\n${code}`);
	assert.ok(code.includes('[day]?[id]?[key]'), `expected chained optional subscripts:\n${code}`);
});

test('chained ?? over indexed array lookup does not force-unwrap element(0)!', () => {
	const { code } = translateSwift(
		{
			'users.ts': `
export interface User { id: string; }
export function pick(stillLinked: User | null, list: User[]): User | null {
  return stillLinked ?? list[0] ?? null;
}
`,
		},
		{ lenientApp: true },
	);
	assert.ok(!code.includes('element(0)!'), `must not force-unwrap list.element(0) inside ?? chain:\n${code}`);
});

test('SourceLines.swiftName flattens colliding basenames to avoid Swift #fileID warnings', () => {
	const lines = new SourceLines(new Map());
	const baseOwners = new Map<string, Set<string>>([
		['index.ios.ts', new Set(['@pkg/a/index.ios.ts', '@pkg/b/index.ios.ts'])],
		['unique.ts', new Set(['src/app/unique.ts'])],
	]);
	lines.name = (f) => f;
	lines.swiftName = (f) => {
		const base = f.split('/').pop() ?? f;
		return (baseOwners.get(base)?.size ?? 0) > 1 ? f.replace(/\//g, '.') : f;
	};
	const sfA = ts.createSourceFile('@pkg/a/index.ios.ts', 'const a = 1;\n', ts.ScriptTarget.Latest, true);
	const sfU = ts.createSourceFile('src/app/unique.ts', 'const u = 1;\n', ts.ScriptTarget.Latest, true);
	const outA = lines.swift(`${lines.mark(sfA.statements[0])}let a = 1`);
	const outU = lines.swift(`${lines.mark(sfU.statements[0])}let u = 1`);
	assert.ok(outA.includes('#sourceLocation(file: "@pkg.a.index.ios.ts", line: 1)'), `expected flattened colliding filename:\n${outA}`);
	assert.ok(outU.includes('#sourceLocation(file: "src/app/unique.ts", line: 1)'), `expected untouched unique path:\n${outU}`);
});

test('shapesParts separates object shape classes and function cells for sharding', () => {
	const { translator } = translateSwift({
		'shapes.ts': `
export function make(cb: (x: number) => string) {
  const obj = { alpha: 1, beta: cb(2) };
  return { obj, cb };
}
`,
	});
	const parts = translator.shapesParts(true);
	assert.ok(parts.objects.length >= 2, `expected separate object shape entries, got ${parts.objects.length}`);
	assert.ok(parts.objects.every((d) => !d.includes('struct FunctionCell_')), 'objects shard must not contain FunctionCell structs');
	assert.ok(parts.cells.every((d) => d.includes('struct FunctionCell_')), 'cells shard must only contain FunctionCell structs');
});
