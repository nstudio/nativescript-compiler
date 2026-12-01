import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { rewrite } from '../../compiler/src/api/rewrite.ts';
import { ELEMENTS, MODELS } from '../../compiler/src/api/elements.ts';
import { scopeTemplate } from '../../compiler/src/api/ir.ts';
import { useCore } from '../core-api.ts';
import { vueComponent } from '../vue.ts';

useCore({ ts, rewrite, ELEMENTS, MODELS, scopeTemplate } as never);

test('vue <script setup> supports defineEmits (call signature, tuple map, and array)', () => {
	const callSig = vueComponent('/app/Badge.vue', `
<template>
  <StackLayout @tap="emit('bump')">
    <Button text="Pick" @tap="pick(42)" />
  </StackLayout>
</template>
<script setup lang="ts">
const emit = defineEmits<{ (e: 'bump'): void; (e: 'select', id: number): void }>();
function pick(id: number) {
  emit('select', id);
}
</script>
`);
	assert.deepEqual(callSig.outputs, ['bump', 'select']);
	assert.deepEqual(callSig.outputFields, { bump: '$emit_bump', select: '$emit_select' });
	assert.ok(callSig.source.includes("import { output } from '@nativescript/release';"));
	assert.ok(callSig.source.includes('readonly $emit_bump = output<void>();'));
	assert.ok(callSig.source.includes('readonly $emit_select = output<number>();'));
	assert.ok(callSig.source.includes('this.$emit_bump.emit()'));
	assert.ok(callSig.source.includes('this.$emit_select.emit(id)'));

	const tupleMap = vueComponent('/app/Card.vue', `
<template>
  <Button text="Go" @tap="$emit('done', 'ok')" />
</template>
<script setup lang="ts">
defineEmits<{ done: [status: string]; reset: [] }>();
</script>
`);
	assert.deepEqual(tupleMap.outputs, ['done', 'reset']);
	assert.ok(tupleMap.source.includes('readonly $emit_done = output<string>();'));
	assert.ok(tupleMap.source.includes('readonly $emit_reset = output<void>();'));
	assert.ok(tupleMap.source.includes("this.$emit_done.emit('ok')"));
});

test('vue <script setup> records function-prop arity in defineProps and keeps local interfaces', () => {
	const ir = vueComponent('/app/Item.vue', `
<template>
  <StackLayout @tap="onBump">
    <Label :text="label" />
  </StackLayout>
</template>
<script setup lang="ts">
interface Props {
  label: string;
  onBump: () => void;
  onDetail?: (e: any) => void;
}
const props = defineProps<Props>();
</script>
`);
	assert.deepEqual(ir.props, ['label', 'onBump', 'onDetail']);
	assert.deepEqual(ir.optional, ['onDetail']);
	assert.ok(ir.source.includes('interface Props'), 'keeps local interface');
	// 0-arg function prop called without $event
	assert.ok(ir.source.includes('this.onBump();'), `expected 0-arg call, got:\n${ir.source}`);
});
