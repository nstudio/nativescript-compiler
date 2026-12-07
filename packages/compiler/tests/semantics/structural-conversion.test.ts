import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsDeepRecordRead, structural, type StructuralFacts } from '../../src/semantics/conversion.ts';
import { parseNativeType } from '../../src/semantics/types.ts';

const shapes = new Set(['Item', 'WideItem', 'Card']);
const facts: StructuralFacts = {
	shape: (name) => shapes.has(name),
	extends: (sub, base) => sub === 'Dog' && base === 'Animal',
};

test('structural composes fromAny, copy, toRecord, nullish, tuple, and containers recursively', () => {
	assert.deepEqual(structural(parseNativeType('JSRecord<Any?>'), parseNativeType('JSRecord<Item>'), facts), {
		step: 'elements',
		container: 'record',
		element: { step: 'fromAny' },
	});
	assert.deepEqual(structural(parseNativeType('JSRecord<JSArray<Any?>>'), parseNativeType('JSRecord<JSArray<Item>>'), facts), {
		step: 'elements',
		container: 'record',
		element: { step: 'elements', container: 'array', element: { step: 'fromAny' } },
	});
	assert.deepEqual(structural(parseNativeType('JSMap<String, WideItem>'), parseNativeType('JSMap<String, Item>'), facts), {
		step: 'elements',
		container: 'map',
		element: { step: 'copy' },
	});
	assert.deepEqual(structural(parseNativeType('JSNullish<JSArray<Any?>>'), parseNativeType('JSNullish<JSArray<Item>>'), facts), {
		step: 'nullish',
		inner: { step: 'elements', container: 'array', element: { step: 'fromAny' } },
	});
	assert.deepEqual(structural(parseNativeType('Pair<Any?, WideItem>'), parseNativeType('Pair<String, Item>'), facts), {
		step: 'tuple',
		elements: [{ step: 'fromAny' }, { step: 'copy' }],
	});
	assert.deepEqual(structural(parseNativeType('JSArray<WideItem>'), parseNativeType('JSArray<JSRecord<Any?>>'), facts), {
		step: 'elements',
		container: 'array',
		element: { step: 'toRecord' },
	});
});

test('needsDeepRecordRead detects all compound value types while leaving primitives/any shallow', () => {
	const isShape = (n: string) => shapes.has(n);
	assert.equal(needsDeepRecordRead(parseNativeType('Any?'), isShape), false);
	assert.equal(needsDeepRecordRead(parseNativeType('String'), isShape), false);
	assert.equal(needsDeepRecordRead(parseNativeType('Double'), isShape), false);
	assert.equal(needsDeepRecordRead(parseNativeType('Boolean'), isShape), false);
	assert.equal(needsDeepRecordRead(parseNativeType('Item'), isShape), true);
	assert.equal(needsDeepRecordRead(parseNativeType('Item?'), isShape), true);
	assert.equal(needsDeepRecordRead(parseNativeType('JSRecord<Boolean>'), isShape), true);
	assert.equal(needsDeepRecordRead(parseNativeType('JSArray<Item>'), isShape), true);
	assert.equal(needsDeepRecordRead(parseNativeType('JSNullish<Item>'), isShape), true);
	assert.equal(needsDeepRecordRead(parseNativeType('Pair<String, Double>'), isShape), true);
	assert.equal(needsDeepRecordRead(parseNativeType('JSMap<String, Item>'), isShape), true);
});
