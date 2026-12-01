import { basename } from 'node:path';
import type { Attr, ComponentIR, Event, QueryHook, Scope, TNode, Watcher } from '@nstudio/nativescript-compiler/adapter-api';
import { core, ts } from './core-api.ts';
import { svelteStyles, type SvelteCompile } from './styles.ts';

/** Svelte 5's `parse` from the app's own `svelte/compiler`. */
export type SvelteParse = (source: string, options: { modern: true }) => any;

/**
 * A Svelte Native component in Svelte 5's runes mode (`$state`, `$derived`,
 * `$effect`, `$props`, snippets, event attributes/directives, `bind:`, `<listView>`
 * with `<Template>`, keyed `{#each}`) as a virtual class: state is a ref (deep,
 * compared with `Object.is`, as a `$state` proxy is), derived values are getters,
 * and `$effect`s are watchers.
 */
export function svelte5Component(path: string, text: string, parse: SvelteParse, platform: 'ios' | 'android' = 'ios', compile?: SvelteCompile): ComponentIR {
  const name = basename(path, '.svelte');
  const ast = parse(text, { modern: true });
  if (ast.module) throw new Error(`${path}: <script module> is not supported in a release build yet`);
  const src = (n: { start: number; end: number }) => text.slice(n.start, n.end);
  const script = ast.instance ? src(ast.instance.content) : '';
  const sf = ts.createSourceFile(path + '.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

  const imports: string[] = [];
  const typeDecls: string[] = [];
  const fields: string[] = [];
  const props: string[] = [];
  const optional: string[] = [];
  const components = new Set<string>();
  let templateTag = '';
  const scope: Scope = { names: new Map() };
  const arity = new Map<string, number>();
  const later: (() => void)[] = [];
  const watchers: Watcher[] = [];
  const types = new Map<string, ts.TypeLiteralNode>();
  const rune = (e: ts.Expression | undefined) => {
    if (!e || !ts.isCallExpression(e)) return '';
    const callee = e.expression.getText();
    return /^\$(state|derived|effect|props|inspect|host|bindable)(\.\w+)?$/.test(callee) ? callee : '';
  };

  for (const st of sf.statements) {
    if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) {
      typeDecls.push(st.getText());
      if (!ts.getModifiers(st)?.length) {
        const literal = ts.isInterfaceDeclaration(st) ? ts.factory.createTypeLiteralNode(st.members) : st.type;
        if (ts.isTypeLiteralNode(literal)) types.set(st.name.text, literal);
      }
    }
  }
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) {
      const from = (st.moduleSpecifier as ts.StringLiteral).text;
      // `./Row.svelte` is a component; `./store.svelte` (a `.svelte.ts` module) is imported by name.
      if (from.endsWith('.svelte') && st.importClause?.name && !st.importClause.namedBindings) {
        const local = st.importClause!.name!.text;
        components.add(local);
        imports.push(`import ${local} from '${from}';`);
        continue;
      }
      if (from === '@nativescript-community/svelte-native/components') {
        const nb = st.importClause?.namedBindings;
        if (nb && ts.isNamedImports(nb)) {
          for (const el of nb.elements) {
            if ((el.propertyName ?? el.name).text === 'Template') templateTag = el.name.text;
            else throw new Error(`${path}: ${el.getText()} from @nativescript-community/svelte-native/components is not supported in a release build yet`);
          }
          continue;
        }
        throw new Error(`${path}: unsupported import from @nativescript-community/svelte-native/components`);
      }
      imports.push(st.getText());
      continue;
    }
    if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) continue;
    if (ts.isFunctionDeclaration(st) && st.name) {
      const fn = st.name.text;
      arity.set(fn, st.parameters.length);
      scope.names.set(fn, `this.${fn}`);
      later.push(() => {
        const ret = st.type ? `: ${st.type.getText()}` : '';
        const async = ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ? 'async ' : '';
        fields.push(`  ${async}${fn}(${st.parameters.map((p) => p.getText()).join(', ')})${ret} ${core.rewrite(st.body!.getText(), scope, 'statements')}`);
      });
      continue;
    }
    if (ts.isExpressionStatement(st) && rune(st.expression)) {
      const call = st.expression as ts.CallExpression;
      if (rune(call) !== '$effect') throw new Error(`${path}: ${rune(call)} is not supported in a release build yet`);
      const fn = call.arguments[0];
      if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) || fn.parameters.length) throw new Error(`${path}: $effect needs a function`);
      if (!ts.isBlock(fn.body) || hasReturnValue(fn.body)) throw new Error(`${path}: an $effect's teardown is not supported in a release build yet`);
      const m = `$fx${watchers.length}`;
      watchers.push({ source: null, handler: m, arity: 0, immediate: false });
      later.push(() => fields.push(`  ${m}() ${core.rewrite((fn.body as ts.Block).getText(), scope, 'statements')}`));
      continue;
    }
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        const kind = rune(d.initializer);
        if (kind === '$props') {
          if (!ts.isObjectBindingPattern(d.name)) throw new Error(`${path}: $props() needs destructuring (let { a, b }: Props = $props())`);
          const declared = d.type && ts.isTypeReferenceNode(d.type) ? types.get(d.type.typeName.getText()) : d.type;
          if (!declared || !ts.isTypeLiteralNode(declared)) throw new Error(`${path}: $props() needs a type (an object type, or an interface the script declares)`);
          for (const e of d.name.elements) {
            const prop = (e.propertyName ?? e.name).getText();
            if (e.dotDotDotToken || e.propertyName) throw new Error(`${path}: prop ${e.getText()} (renames, rest) is not supported in a release build yet`);
            const member = declared.members.find((m): m is ts.PropertySignature => ts.isPropertySignature(m) && m.name.getText() === prop);
            if (!member?.type) throw new Error(`${path}: prop "${prop}" needs a type`);
            if (ts.isFunctionTypeNode(member.type)) arity.set(prop, member.type.parameters.length);
            props.push(prop);
            const isOpt = !!member.questionToken || !!e.initializer;
            if (isOpt) optional.push(prop);
            fields.push(`  ${prop}${isOpt ? '?' : '!'}: ${member.type.getText()};`);
            if (e.initializer) {
              const defText = e.initializer.getText();
              scope.names.set(prop, `(this.${prop} ?? ${defText})`);
            } else {
              scope.names.set(prop, `this.${prop}`);
            }
          }
          continue;
        }
        if (!ts.isIdentifier(d.name)) throw new Error(`${path}: ${d.getText().slice(0, 40)}: destructuring is not supported in a release build yet`);
        const id = d.name.text;
        const init = d.initializer as ts.CallExpression | undefined;
        if (kind === '$state') {
          scope.names.set(id, `this.${id}.value`);
          const typeArg = init!.typeArguments?.[0]?.getText() ?? d.type?.getText();
          later.push(() => fields.push(`  ${id} = $ref${typeArg ? `<${typeArg}>` : ''}(${init!.arguments[0] ? core.rewrite(init!.arguments[0].getText(), scope) : 'undefined'});`));
          continue;
        }
        if (kind === '$derived' || kind === '$derived.by') {
          scope.names.set(id, `this.${id}`);
          later.push(() => fields.push(`  get ${id}()${d.type ? `: ${d.type.getText()}` : ''} ${derivedBody(init!, kind, scope, path)}`));
          continue;
        }
        if (kind) throw new Error(`${path}: ${kind} is not supported in a release build yet`);
        // A plain declaration: not reactive in runes mode.
        scope.names.set(id, `this.${id}`);
        const mutable = !!(st.declarationList.flags & ts.NodeFlags.Let);
        later.push(() => fields.push(`  ${mutable ? '' : 'readonly '}${id}${d.type ? `: ${d.type.getText()}` : ''} = ${d.initializer ? core.rewrite(d.initializer.getText(), scope) : 'undefined'};`));
      }
      continue;
    }
    throw new Error(`${path}: unsupported top-level statement in <script>: ${st.getText().slice(0, 60)}`);
  }
  for (const f of later) f();

  const methods: string[] = [];
  let next = 0;
  type Loop = { item: string; index: string; param: string };
  /** Where template code is: the loop variables in scope, and snippet parameters as the expressions they were rendered with. */
  type Ctx = { loops: Loop[]; names: Map<string, string> };
  const params = (c: Ctx) => c.loops.map((l) => l.param).join(', ');
  const args = (c: Ctx) => c.loops.flatMap((l) => [l.item, l.index]).join(', ');
  const local = (c: Ctx, extra: Record<string, string> = {}): Scope => {
    const names = new Map(scope.names);
    for (const l of c.loops) { names.delete(l.item); names.delete(l.index); }
    for (const [k, v] of c.names) names.set(k, v);
    for (const [k, v] of Object.entries(extra)) names.set(k, v);
    return { names };
  };
  const expr = (code: string, c: Ctx) => {
    const m = `$b${next++}`;
    methods.push(`  ${m}(${params(c)}) { return ${core.rewrite(code, local(c))}; }`);
    return m;
  };
  const handler = (e: any, c: Ctx, once = false) => {
    const m = `$e${next++}`;
    let body: string;
    if (e.type === 'ArrowFunctionExpression' || e.type === 'FunctionExpression') {
      // `(e) => (query = e.value)`: the parameter is the event.
      const param = e.params[0]?.name;
      const extra = param ? { [param]: '$event' } : {};
      body = e.body.type === 'BlockStatement' ? core.rewrite(src(e.body), local(c, extra), 'statements') : `${core.rewrite(src(e.body), local(c, extra)).slice(1, -1)};`;
    } else {
      const code = src(e);
      body = `${core.rewrite(code, local(c)).slice(1, -1)}(${arity.get(code) === 0 ? '' : '$event'});`;
    }
    if (once) {
      const flag = `$once${next++}`;
      fields.push(`  private ${flag} = false;`);
      body = `if (this.${flag}) return; this.${flag} = true; ${body}`;
    }
    methods.push(`  ${m}(${[params(c), '$event: $EventData'].filter(Boolean).join(', ')}) { ${body} }`);
    return m;
  };
  const bindPropType = (tag: string, prop: string) => {
    const model = core.MODELS[tag];
    if (model && model.prop === prop) return model.type;
    if (prop === 'checked') return 'boolean';
    if (prop === 'value' || prop === 'selectedIndex') return 'number';
    return 'string';
  };
  const bindHandler = (exprNode: any, propType: string, c: Ctx) => {
    const m = `$e${next++}`;
    let body: string;
    if (exprNode.type === 'SequenceExpression') {
      const setter = exprNode.expressions[1];
      body = `(${core.rewrite(src(setter), local(c))})($event.value as ${propType});`;
    } else {
      body = `${core.rewrite(`${src(exprNode)} = $event.value as ${propType}`, local(c), 'statements')}`;
    }
    methods.push(`  ${m}(${[params(c), '$event: $EventData'].filter(Boolean).join(', ')}) { ${body} }`);
    return m;
  };
  const bindThisHook = (exprNode: any, c: Ctx): QueryHook => {
    const set = `$q${next++}`;
    const unset = `$q${next++}`;
    const target = src(exprNode);
    const setBody = core.rewrite(`${target} = { nativeView: $v } as any`, local(c, { $v: '$v' }), 'statements');
    const unsetBody = core.rewrite(`${target} = null`, local(c), 'statements');
    methods.push(`  ${set}(${[params(c), '$v: any'].filter(Boolean).join(', ')}) { ${setBody} }`);
    methods.push(`  ${unset}(${[params(c), '$v: any'].filter(Boolean).join(', ')}) { ${unsetBody} }`);
    return { set, unset, on: 'view' };
  };
  const value = (a: any, c: Ctx): Attr => {
    if (a.value === true) return { name: a.name, value: 'true' };
    if (!Array.isArray(a.value)) return { name: a.name, method: expr(src(a.value.expression), c) };
    if (a.value.length === 1 && a.value[0].type === 'Text') return { name: a.name, value: a.value[0].data };
    // `class="row {extra}"`: text and expressions join as a template literal.
    const parts = a.value.map((v: any) => (v.type === 'Text' ? v.data.replace(/[`$\\]/g, '\\$&') : '${' + src(v.expression) + '}')).join('');
    return { name: a.name, method: expr('`' + parts + '`', c) };
  };

  const snippets = new Map<string, any>();
  const collect = (n: any) => {
    if (!n || typeof n !== 'object') return;
    // `<Template>` owns its own `children` snippet; do not register it as a component-wide snippet.
    if (n.type === 'Component' && templateTag && n.name === templateTag) return;
    if (n.type === 'SnippetBlock') {
      if (snippets.has(n.expression.name)) throw new Error(`${path}: two snippets named ${n.expression.name}`);
      snippets.set(n.expression.name, n);
    }
    for (const v of Object.values(n)) if (Array.isArray(v)) v.forEach(collect); else if (v && typeof v === 'object') collect(v);
  };
  collect(ast.fragment);

  const listTemplates = (n: any, attrs: Attr[], c: Ctx): TNode[] => {
    const items = attrs.find((a) => a.name === 'items');
    if (!items || !('method' in items)) throw new Error(`${path}: <listView> needs items={…}`);
    const list = `this.${items.method}(${args(c)})`;
    const selector = n.attributes.find((a: any) => a.type === 'Attribute' && a.name === 'itemTemplateSelector');
    if (selector) {
      if (selector.value === true || Array.isArray(selector.value)) throw new Error(`${path}: itemTemplateSelector={…} needs a function`);
      const selExpr = selector.value.expression;
      const selArgs = selExpr.type === 'ArrowFunctionExpression' || selExpr.type === 'FunctionExpression'
        ? ['$item', '$index', list].slice(0, selExpr.params.length)
        : ['$item', '$index', list];
      const m = `$b${next++}`;
      const p = [params(c), `$item = ${list}[0]`, '$index = 0'].filter(Boolean).join(', ');
      methods.push(`  ${m}(${p}): string { return (${core.rewrite(src(selExpr), local(c))})(${selArgs.join(', ')}); }`);
      attrs.push({ name: 'itemTemplateSelector', method: m });
    }
    const out: TNode[] = [];
    for (const t of n.fragment.nodes) {
      if (t.type === 'Text' || t.type === 'Comment') continue;
      if (t.type !== 'Component' || !templateTag || t.name !== templateTag) throw new Error(`${path}: a listView's children are <Template> item templates`);
      let key = 'default';
      let item = `$item${c.loops.length}`;
      let index = `$i${c.loops.length}`;
      for (const a of t.attributes) {
        if (a.type === 'LetDirective' && a.name === 'item') item = a.expression ? src(a.expression) : 'item';
        else if (a.type === 'LetDirective' && a.name === 'index') index = a.expression ? src(a.expression) : 'index';
        else if (a.type === 'Attribute' && a.name === 'key' && Array.isArray(a.value) && a.value.length === 1 && a.value[0].type === 'Text') key = a.value[0].data;
        else throw new Error(`${path}: <${templateTag} ${a.type === 'LetDirective' ? 'let:' : ''}${a.name}> is not supported in a release build yet`);
      }
      // Svelte 5 `{#snippet children({ item, index })}` inside `<Template>`.
      const snippet = t.fragment.nodes.find((x: any) => x.type === 'SnippetBlock' && x.expression?.name === 'children');
      let bodyNodes = t.fragment.nodes;
      if (snippet) {
        const param = snippet.parameters?.[0];
        if (param?.type === 'ObjectPattern') {
          for (const prop of param.properties) {
            if (prop.type === 'Property' && prop.key?.type === 'Identifier' && prop.value?.type === 'Identifier') {
              if (prop.key.name === 'item') item = prop.value.name;
              else if (prop.key.name === 'index') index = prop.value.name;
            }
          }
        } else if (param?.type === 'Identifier') {
          item = param.name;
        }
        bodyNodes = snippet.body.nodes;
      }
      const loop: Loop = { item, index, param: `${item} = ${list}[0], ${index} = 0` };
      const inner: Ctx = { loops: [...c.loops, loop], names: withoutNames(c.names, [item, index]) };
      out.push({ kind: 'template', key, item, index, body: nodes(bodyNodes, inner) });
    }
    return out;
  };

  const nodes = (list: any[], c: Ctx): TNode[] => {
    const out: TNode[] = [];
    for (const n of list) {
      if (n.type === 'Text' || n.type === 'Comment' || n.type === 'SnippetBlock') continue;
      if (n.type === 'RegularElement' || n.type === 'Component') {
        const attrs: Attr[] = [];
        const events: Event[] = [];
        const queries: QueryHook[] = [];
        const canonicalTag = n.type === 'RegularElement' ? core.canonical(n.name) : null;
        const isList = canonicalTag === 'ListView';
        for (let a of n.attributes) {
          if (isList && a.type === 'Attribute' && a.name === 'itemTemplateSelector') continue;
          if (a.type === 'OnDirective') {
            if (!a.expression) throw new Error(`${path}: event forwarding (on:${a.name} without handler) is not supported in a release build yet`);
            const unsupportedMod = (a.modifiers ?? []).find((m: string) => m !== 'once');
            if (unsupportedMod) throw new Error(`${path}: on:${a.name}|${unsupportedMod} is not supported in a release build yet`);
            events.push({ name: a.name, method: handler(a.expression, c, (a.modifiers ?? []).includes('once')) });
            continue;
          }
          if (a.type === 'BindDirective') {
            if (a.name === 'this') {
              queries.push(bindThisHook(a.expression, c));
              continue;
            }
            const prop = a.name;
            const propType = bindPropType(canonicalTag ?? '', prop);
            if (a.expression.type === 'SequenceExpression') {
              attrs.push({ name: prop, method: expr(`(${src(a.expression.expressions[0])})()`, c) });
            } else {
              attrs.push({ name: prop, method: expr(src(a.expression), c) });
            }
            events.push({ name: `${prop}Change`, method: bindHandler(a.expression, propType, c) });
            continue;
          }
          if (a.type !== 'Attribute') throw new Error(`${path}: ${a.type} ${a.name ?? ''} is not supported in a release build yet`);
          // svelte-native sets `ios:x` on iOS and `android:x` on Android only.
          const prefix = /^(ios|android):/.exec(a.name)?.[1];
          if (prefix && prefix !== platform) continue;
          if (prefix) a = { ...a, name: a.name.slice(prefix.length + 1) };
          // `ontap={…}` on an element listens to `tap`; on a component it is a callback prop.
          if (n.type === 'RegularElement' && /^on/.test(a.name)) {
            if (a.value === true || Array.isArray(a.value)) throw new Error(`${path}: ${a.name} needs a function`);
            events.push({ name: a.name.slice(2), method: handler(a.value.expression, c) });
          } else attrs.push(value(a, c));
        }
        if (n.type === 'Component') {
          if (!components.has(n.name)) throw new Error(`${path}: <${n.name}> is not an imported component`);
          if (n.fragment.nodes.some((x: any) => x.type !== 'Text' && x.type !== 'Comment')) throw new Error(`${path}: children of <${n.name}> are not supported in a release build yet`);
          out.push({ kind: 'component', name: n.name, props: attrs, events, ...(queries.length ? { queries } : {}) });
          continue;
        }
        const tag = canonicalTag;
        if (!tag) throw new Error(`${path}: <${n.name}> is not a @nativescript/core element the release build knows`);
        out.push({ kind: 'element', tag, attrs, events, ...(queries.length ? { queries } : {}), children: isList ? listTemplates(n, attrs, c) : nodes(n.fragment.nodes, c) });
        continue;
      }
      if (n.type === 'IfBlock') {
        const branches: { cond: string | null; body: TNode[] }[] = [];
        let block = n;
        while (block) {
          branches.push({ cond: expr(src(block.test), c), body: nodes(block.consequent.nodes, c) });
          const otherwise = block.alternate;
          if (!otherwise) break;
          const elseif = otherwise.nodes.find((x: any) => x.type === 'IfBlock' && x.elseif);
          if (elseif) { block = elseif; continue; }
          branches.push({ cond: null, body: nodes(otherwise.nodes, c) });
          break;
        }
        out.push({ kind: 'if', branches });
        continue;
      }
      if (n.type === 'EachBlock') {
        if (n.fallback) throw new Error(`${path}: {:else} in {#each} is not supported in a release build yet`);
        if (n.context?.type !== 'Identifier') throw new Error(`${path}: {#each} needs an item name (destructuring is not supported in a release build yet)`);
        const item = n.context.name;
        const index = n.index ?? `$i${c.loops.length}`;
        const items = expr(src(n.expression), c);
        const inner: Ctx = { loops: [...c.loops, { item, index, param: `${item} = this.${items}(${args(c)})[0], ${index} = 0` }], names: withoutNames(c.names, [item, index]) };
        out.push({ kind: 'for', items, key: n.key ? expr(src(n.key), inner) : null, item, index, body: nodes(n.body.nodes, inner) });
        continue;
      }
      if (n.type === 'RenderTag') {
        // A snippet renders in place: its parameters read the expressions it was rendered with.
        const call = n.expression;
        const snippet = call.type === 'CallExpression' && call.callee.type === 'Identifier' ? snippets.get(call.callee.name) : undefined;
        if (!snippet) throw new Error(`${path}: {@render ${src(call)}} renders a snippet this component does not declare`);
        const names = new Map(c.names);
        snippet.parameters.forEach((p: any, i: number) => {
          if (p.type !== 'Identifier') throw new Error(`${path}: snippet ${call.callee.name}'s parameters need names`);
          const arg = call.arguments[i];
          names.set(p.name, arg ? core.rewrite(src(arg), local(c)) : 'undefined');
        });
        out.push(...nodes(snippet.body.nodes, { loops: c.loops, names }));
        continue;
      }
      throw new Error(`${path}: ${n.type} in a template is not supported in a release build yet`);
    }
    return out;
  };

  const template = nodes(ast.fragment.nodes, { loops: [], names: new Map() });

  const source = [
    `import { $ref, type EventData as $EventData } from '@nativescript/release';`,
    ...imports,
    ...typeDecls,
    '',
    `export default class ${name} {`,
    ...fields,
    ...methods,
    '}',
    '',
  ].join('\n');
  const { styles, scope: styleScope } = compile ? svelteStyles(path, text, compile, 'client') : { styles: [], scope: null };
  return { name, file: path + '.ts', source, props, ...(optional.length ? { optional } : {}), template: styleScope ? core.scopeTemplate(template, styleScope) : template, styles, watchers: watchers.length ? watchers : undefined };
}

function derivedBody(init: ts.CallExpression, kind: string, scope: Scope, path: string): string {
  const arg = init.arguments[0];
  if (kind === '$derived') return `{ return ${core.rewrite(arg.getText(), scope)}; }`;
  if (!arg || !(ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))) throw new Error(`${path}: $derived.by needs a function`);
  return ts.isBlock(arg.body) ? core.rewrite(arg.body.getText(), scope, 'statements') : `{ return ${core.rewrite(arg.body.getText(), scope)}; }`;
}

function withoutNames(names: Map<string, string>, shadowed: string[]): Map<string, string> {
  const out = new Map(names);
  for (const s of shadowed) out.delete(s);
  return out;
}

function hasReturnValue(body: ts.Block): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (found || ts.isFunctionLike(n)) return;
    if (ts.isReturnStatement(n) && n.expression) found = true;
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(body, visit);
  return found;
}

/**
 * A `.svelte.ts` module's runes, as Svelte compiles them: a class's `$state`
 * field is a ref behind an accessor pair and a `$derived` field a getter.
 */
export function svelteModule(path: string, text: string): string | null {
  const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const edits: { start: number; end: number; text: string }[] = [];
  const runeOf = (e: ts.Expression | undefined) => (e && ts.isCallExpression(e) && /^\$(state|derived)(\.\w+)?$/.test(e.expression.getText()) ? e.expression.getText() : '');
  const visit = (n: ts.Node) => {
    if (ts.isPropertyDeclaration(n) && ts.isClassLike(n.parent) && runeOf(n.initializer)) {
      const id = n.name.getText();
      const init = n.initializer as ts.CallExpression;
      const kind = runeOf(init);
      const type = init.typeArguments?.[0]?.getText() ?? n.type?.getText();
      let code: string;
      if (kind === '$state') {
        code = `$${id} = $ref${type ? `<${type}>` : ''}(${init.arguments[0]?.getText() ?? 'undefined'});\n  get ${id}()${type ? `: ${type}` : ''} { return this.$${id}.value; }\n  set ${id}(value${type ? `: ${type}` : ''}) { this.$${id}.value = value; }`;
      } else if (kind === '$derived') code = `get ${id}()${n.type ? `: ${n.type.getText()}` : ''} { return ${init.arguments[0].getText()}; }`;
      else throw new Error(`${path}: ${kind} is not supported in a release build yet`);
      edits.push({ start: n.getStart(), end: n.getEnd(), text: code });
      return;
    }
    if (ts.isCallExpression(n) && /^\$(state|derived|effect)\b/.test(n.expression.getText())) {
      throw new Error(`${path}: ${n.expression.getText()} outside a class field is not supported in a .svelte.ts module in a release build yet`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (!edits.length) return null;
  let out = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return `import { $ref } from '@nativescript/release';\n` + out;
}
