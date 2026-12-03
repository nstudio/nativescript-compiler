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

test('vue supports custom registered elements and v-model fallback (#59)', () => {
	const elements = new Map([
		['div', { tagKey: 'View', className: 'View' }],
		['span', { tagKey: 'Text', className: 'Text' }],
		['UIButton', { tagKey: 'Button$2', className: 'Button' }],
		['UITextField', { tagKey: 'TextField', className: 'TextField' }],
	]);
	const ir = vueComponent(
		'/app/Custom.vue',
		`
<template>
  <Page>
    <div>
      <span>Hello</span>
      <UIButton text="Tap" />
      <UITextField v-model="query" />
    </div>
  </Page>
</template>
<script setup lang="ts">
import { ref } from 'nativescript-vue';
const query = ref('');
</script>
`,
		{ elements },
	);
	const page = ir.template[0] as any;
	assert.equal(page.tag, 'Page');
	const div = page.children[0];
	assert.equal(div.tag, 'View');
	assert.equal(div.children[0].tag, 'Text');
	assert.deepEqual(div.children[0].attrs, [{ name: 'text', value: 'Hello' }]);
	assert.equal(div.children[1].tag, 'Button$2');
	const field = div.children[2];
	assert.equal(field.tag, 'TextField');
	assert.ok(field.attrs.some((a: any) => a.name === 'text' && a.method), 'v-model binds text prop');
	assert.ok(field.events.some((e: any) => e.name === 'textChange'), 'v-model binds textChange event');
});

test('vue binds text and interpolation children to text attr (#59)', () => {
	const ir = vueComponent(
		'/app/Text.vue',
		`
<template>
  <Page>
    <StackLayout>
      <Label>Hello {{ name }}</Label>
      <Label>{{ count }}</Label>
      <Label>Plain text</Label>
      <Label text="Explicit">Ignored</Label>
    </StackLayout>
  </Page>
</template>
<script setup lang="ts">
import { ref } from 'nativescript-vue';
const name = ref('world');
const count = ref(1);
</script>
`,
	);
	const stack = (ir.template[0] as any).children[0];
	assert.equal(stack.children[0].attrs.length, 1);
	assert.equal(stack.children[0].attrs[0].name, 'text');
	assert.ok(stack.children[0].attrs[0].method);
	assert.ok(ir.source.includes('`Hello ${this.name.value}`'), ir.source);
	assert.equal(stack.children[1].attrs[0].name, 'text');
	assert.ok(stack.children[1].attrs[0].method);
	assert.deepEqual(stack.children[2].attrs, [{ name: 'text', value: 'Plain text' }]);
	assert.deepEqual(stack.children[3].attrs, [{ name: 'text', value: 'Explicit' }]);
});

test('vue flattens <template v-if / v-else-if / v-else / v-for> wrappers (#59)', () => {
	const ir = vueComponent(
		'/app/Tpl.vue',
		`
<template>
  <Page>
    <StackLayout>
      <template v-if="mode === 1">
        <Label text="a" />
        <Label text="b" />
      </template>
      <template v-else-if="mode === 2">
        <Label text="c" />
      </template>
      <template v-else>
        <Label text="d" />
      </template>
      <template v-for="item in items" :key="item">
        <Label :text="item" />
      </template>
    </StackLayout>
  </Page>
</template>
<script setup lang="ts">
const mode = 1;
const items = ['x', 'y'];
</script>
`,
	);
	const stack = (ir.template[0] as any).children[0];
	assert.equal(stack.children[0].kind, 'if');
	assert.equal(stack.children[0].branches.length, 3);
	assert.equal(stack.children[0].branches[0].body.length, 2);
	assert.equal(stack.children[0].branches[1].body.length, 1);
	assert.equal(stack.children[0].branches[2].cond, null);
	assert.equal(stack.children[0].branches[2].body.length, 1);
	assert.equal(stack.children[1].kind, 'for');
	assert.equal(stack.children[1].body.length, 1);
	assert.equal(stack.children[1].body[0].tag, 'Label');
});

test('vue merges static class and dynamic :class into one class attr (#59)', () => {
	const ir = vueComponent(
		'/app/Cls.vue',
		`
<template>
  <Page>
    <Label class="base" :class="extra" />
  </Page>
</template>
<script setup lang="ts">
const extra = 'on';
</script>
`,
	);
	const label = (ir.template[0] as any).children[0];
	const classAttrs = label.attrs.filter((a: any) => a.name === 'class');
	assert.equal(classAttrs.length, 1, 'emits a single merged class attr');
	assert.ok(classAttrs[0].method, 'merged class attr uses a binding method');
	assert.ok(ir.source.includes('"base"') && ir.source.includes('this.extra'), ir.source);
});
