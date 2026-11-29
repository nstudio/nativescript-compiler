// Unit tests for the @nstudio/nativescript-compiler-effect-ui adapter transform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
