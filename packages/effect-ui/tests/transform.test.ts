// Unit tests for the @nstudio/nativescript-compiler-effect-ui adapter transform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { useCore } from '../core-api.ts';
import { transformEffectSource } from '../transform.ts';

useCore({ ts } as never);

test('transformEffectSource lowers Context.Service / Command.Service / Data.TaggedError classes cleanly', () => {
	const serviceSrc = `
		export class Counter extends Context.Service<Counter, { count: number }>()("app/Counter") {
			static readonly initial = 0;
			static make() { return { count: this.initial }; }
		}
	`;
	const loweredService = transformEffectSource(serviceSrc, '/app/src/counter.ts');
	assert.ok(loweredService.includes('export interface Counter'), 'should emit nominal interface for Service');
	assert.ok(loweredService.includes('export const Counter ='), 'should emit const singleton for Service');
	assert.ok(!loweredService.includes('class Counter extends Context.Service'), 'should remove dynamic extends call');

	const errorSrc = `
		export class NotFound extends Data.TaggedError("NotFound")<{ readonly id: string }> {}
	`;
	const loweredError = transformEffectSource(errorSrc, '/app/src/errors.ts');
	assert.ok(!loweredError.includes('extends Data.TaggedError('), 'should lower Data.TaggedError call heritage');
	assert.ok(loweredError.includes('readonly _tag = "NotFound"'), 'should materialize _tag field');
});

test('transformEffectSource rewrites dynamic @nativescript/core imports in nativescript-effect-ui to static imports', () => {
	const src = `
		export function boot() {
			void import('@nativescript/core').then(({ Application, Utils }) => {
				console.log(Application, Utils);
			});
		}
	`;
	const out = transformEffectSource(src, '/node_modules/@nstudio/nativescript-effect-ui/src/host.ts');
	assert.ok(out.startsWith("import { Application, Utils } from '@nativescript/core';"));
	assert.ok(!out.includes("import('@nativescript/core')"));

	// A workspace package linked outside node_modules (e.g. packages/effect-ui/src/...) is recognized by its package.json name.
	const dir = mkdtempSync(join(tmpdir(), 'ns-effect-ui-ws-'));
	try {
		mkdirSync(join(dir, 'packages/effect-ui/src/keyboard'), { recursive: true });
		writeFileSync(join(dir, 'packages/effect-ui/package.json'), JSON.stringify({ name: '@nstudio/nativescript-effect-ui' }));
		const wsFile = join(dir, 'packages/effect-ui/src/keyboard/index.ts');
		writeFileSync(wsFile, src);
		const wsOut = transformEffectSource(src, wsFile);
		assert.ok(wsOut.startsWith("import { Application, Utils } from '@nativescript/core';"));
		assert.ok(!wsOut.includes("import('@nativescript/core')"));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('transformEffectSource types NSObject.mason_addEventListener in masonkit common.js/common.ts', () => {
	const src = `
		export class ViewBase {
			_view: any;
			reg(arg: string, cb: any) {
				const id = this._view.mason_addEventListener(arg, (event: any) => cb(event));
				this._view.mason_removeEventListenerId(arg, id);
			}
		}
	`;
	const out = transformEffectSource(src, '/node_modules/@triniwiz/nativescript-masonkit/common.js');
	assert.ok(out.includes('interface NSObject { mason_addEventListener('));
	assert.ok(out.includes('(this._view as NSObject).mason_addEventListener('));
	assert.ok(out.includes('(this._view as NSObject).mason_removeEventListenerId('));
});

test('transformEffectSource gives each block tag of nativescript-effect-ui its own @CSSType class', () => {
	const src = [
		"import { CSSType, type View as NSView } from '@nativescript/core';",
		"import { Div } from '@triniwiz/nativescript-masonkit';",
		'function makeBlockElement(tag: string): ElementConstructor {',
		'  class MasonBlockElement extends Div {}',
		'  CSSType(tag)(MasonBlockElement);',
		'  return MasonBlockElement as unknown as ElementConstructor;',
		'}',
		'const BLOCK_OVERRIDE_TAGS = [',
		"  'button',",
		"  'h1',",
		'] as const;',
		'export const marker = 1;',
	].join('\n');
	const out = transformEffectSource(src, '/node_modules/@nstudio/nativescript-effect-ui/src/mason/elements.ts');
	assert.ok(!out.includes('CSSType(tag)'), 'the run-time decoration is gone');
	assert.ok(out.includes("@CSSType('button')\nclass MasonBlockElement_button extends Div {}"));
	assert.ok(out.includes("@CSSType('h1')\nclass MasonBlockElement_h1 extends Div {}"));
	assert.ok(out.includes('button: MasonBlockElement_button as unknown as ElementConstructor, h1: MasonBlockElement_h1 as unknown as ElementConstructor'));
	assert.ok(out.includes('return (masonBlockElements[tag] ?? Div) as unknown as ElementConstructor;'), 'an unlisted tag is a plain Div');
	assert.equal(out.split('\n').indexOf('export const marker = 1;'), src.split('\n').indexOf('export const marker = 1;'), 'source lines keep their numbers');
});
