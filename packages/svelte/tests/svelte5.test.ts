import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { rewrite } from '../../compiler/src/api/rewrite.ts';
import { canonical, ELEMENTS, MODELS } from '../../compiler/src/api/elements.ts';
import { scopeTemplate } from '../../compiler/src/api/ir.ts';
import { useCore } from '../core-api.ts';
import { svelte5Component, type SvelteParse } from '../svelte5.ts';

useCore({ ts, rewrite, canonical, ELEMENTS, MODELS, scopeTemplate } as never);

async function loadSvelte5Parse(): Promise<SvelteParse | null> {
	if (process.env.SVELTE5_COMPILER) {
		const mod = await import(pathToFileURL(process.env.SVELTE5_COMPILER).href);
		return mod.parse;
	}
	try {
		const req = createRequire(import.meta.url);
		const ver = req('svelte/package.json').version as string;
		if (Number(ver.split('.')[0]) >= 5) return req('svelte/compiler').parse;
	} catch {}
	return null;
}

const parse = await loadSvelte5Parse();
const skip = !parse ? 'needs svelte 5 compiler (or SVELTE5_COMPILER env)' : false;

test('svelte 5 preserves local interfaces/types and allows optional/default $props()', { skip }, () => {
	const ir = svelte5Component(
		'/app/Card.svelte',
		`
<stackLayout>
  <label text={title} />
  <label text={items.length.toString()} />
</stackLayout>
<script lang="ts">
  interface Item { id: number; name: string; }
  type Mode = 'a' | 'b';
  interface Props { title?: string; mode: Mode; }
  let { title = 'Default', mode }: Props = $props();
  let items = $state<Item[]>([]);
</script>
`,
		parse!,
	);
	assert.deepEqual(ir.props, ['title', 'mode']);
	assert.deepEqual(ir.optional, ['title']);
	assert.ok(ir.source.includes('interface Item'), 'local interface kept');
	assert.ok(ir.source.includes("type Mode = 'a' | 'b';"), 'non-literal type alias kept');
	assert.ok(ir.source.includes('title?: string;'), 'optional prop emitted');
	assert.ok(ir.source.includes("(this.title ?? 'Default')"), 'default value applied');
});

test('svelte 5 supports on: directives (including |once), bind: directives, and checked={...}', { skip }, () => {
	const ir = svelte5Component(
		'/app/Controls.svelte',
		`
<stackLayout>
  <button text="Tap" on:tap={hit} on:tap|once={() => count++} />
  <switch checked={on} />
  <switch bind:checked={on} />
  <slider bind:value={() => level, (v) => (level = Math.round(v))} />
  <textField bind:text={name} />
</stackLayout>
<script lang="ts">
  let count = $state(0);
  let on = $state(false);
  let level = $state(50);
  let name = $state('');
  function hit() { count++; }
</script>
`,
		parse!,
	);
	const root = ir.template[0];
	assert.equal(root.kind, 'element');
	assert.equal(root.children.length, 5);
	const [btn, sw1, sw2, slider, tf] = root.children;
	assert.equal(btn.kind, 'element');
	assert.equal(btn.events.length, 2);
	assert.ok(ir.source.includes('private $once'), 'on:tap|once guards single invocation');
	assert.equal(sw1.kind, 'element');
	assert.equal(sw1.attrs[0].name, 'checked');
	assert.equal(sw2.kind, 'element');
	assert.equal(sw2.attrs[0].name, 'checked');
	assert.equal(sw2.events[0].name, 'checkedChange');
	assert.equal(slider.kind, 'element');
	assert.equal(slider.attrs[0].name, 'value');
	assert.equal(slider.events[0].name, 'valueChange');
	assert.equal(tf.kind, 'element');
	assert.equal(tf.attrs[0].name, 'text');
	assert.equal(tf.events[0].name, 'textChange');
});

test('svelte 5 supports <listView> with <Template> (let:item and #snippet children) and bind:this', { skip }, () => {
	const ir = svelte5Component(
		'/app/List.svelte',
		`
<listView bind:this={list} {items} itemTemplateSelector={(row) => (row.id % 2 ? 'odd' : 'even')}>
  <Template key="odd" let:item let:index>
    <label text={item.name + ':' + index} />
  </Template>
  <Template key="even">
    {#snippet children({ item, index })}
      <label text={item.name + '#' + index} />
    {/snippet}
  </Template>
</listView>
<script lang="ts">
  import { Template } from '@nativescript-community/svelte-native/components';
  import type { NativeViewElementNode } from '@nativescript-community/svelte-native/dom';
  import type { ListView } from '@nativescript/core';
  type Row = { id: number; name: string };
  let items: Row[] = $state([{ id: 1, name: 'One' }, { id: 2, name: 'Two' }]);
  let list: NativeViewElementNode<ListView> | null = $state(null);
</script>
`,
		parse!,
	);
	const lv = ir.template[0];
	assert.equal(lv.kind, 'element');
	assert.equal(lv.tag, 'ListView');
	assert.equal(lv.queries?.length, 1);
	assert.equal(lv.queries?.[0].on, 'view');
	assert.equal(lv.children.length, 2);
	assert.equal(lv.children[0].kind, 'template');
	assert.equal(lv.children[0].key, 'odd');
	assert.equal(lv.children[1].kind, 'template');
	assert.equal(lv.children[1].key, 'even');
	assert.ok(lv.attrs.some((a) => a.name === 'itemTemplateSelector'));
});

test('svelte 5 supports legacy mode (export let, writable $store, onDestroy, createEventDispatcher, forwarding, $$restProps, @attach)', { skip }, () => {
	const buttonIr = svelte5Component(
		'/app/TapButton.svelte',
		`
<script>
  export let text = '';
</script>
<button {text} {...$$restProps} class="btn" on:tap on:longPress />
`,
		parse!,
		'ios',
		undefined,
		{ restPropKeys: ['col'] },
	);
	assert.equal(buttonIr.passed, true);
	assert.ok(buttonIr.props.includes('text'));
	assert.ok(buttonIr.props.includes('col'));
	assert.deepEqual(buttonIr.outputs, ['tap', 'longPress']);
	assert.ok(buttonIr.source.indexOf('col?: any;') < buttonIr.source.indexOf('$passed!: Set<string>;'), '$passed must come after rest props');

	const pageIr = svelte5Component(
		'/app/DemoPage.svelte',
		`
<svelte:options accessors={true} />
<stackLayout>
  <label text={$count + ':' + local} class:active={local > 0} {@attach fade({ duration: 200 })} />
  <TapButton col="0" text="Go" on:tap={() => step(1)} />
</stackLayout>
<script>
  import { createEventDispatcher, onDestroy } from 'svelte';
  import { writable } from 'svelte/store';
  import { fade } from '@nativescript-community/svelte-native/transitions';
  import TapButton from './TapButton.svelte';
  export let value = 0;
  let local = 0;
  let count = writable(0);
  const dispatch = createEventDispatcher();
  function step(by) {
    local += by;
    value += by;
    count.update((n) => n + by);
    dispatch('change', { value });
  }
  onDestroy(() => count.set(0));
</script>
`,
		parse!,
	);
	assert.equal(pageIr.destroy, '$destroy');
	assert.deepEqual(pageIr.outputs, ['change']);
	assert.ok(pageIr.source.includes('this.count.value'), '$count rewrites to store .value');
	assert.match(pageIr.source, /local = \$ref<number>\(\(?0\)?\);/, 'legacy top-level let becomes reactive $ref');
	assert.match(pageIr.source, /readonly count = \(?writable\(0\)\)?;/, 'store stays a store, not wrapped in $ref');
	assert.ok(pageIr.source.includes('this.$emit_change.emit({ detail: { value: this.value } })') || pageIr.source.includes('this.$emit_change.emit({ detail: { value } })'), 'dispatch rewrites to emitter');
	const root = pageIr.template[0];
	assert.equal(root.kind, 'element');
	const [lbl, child] = root.children;
	assert.equal(lbl.kind, 'element');
	assert.equal(lbl.queries?.length, 1, '@attach lowers to QueryHook');
	assert.ok(lbl.attrs.some((a) => a.name === 'class'), 'class:active lowers to bound class');
	assert.equal(child.kind, 'component');
	assert.equal(child.events[0].payload, true);
});
