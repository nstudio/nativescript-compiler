import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { AppSources, CoreApi, FrameworkAdapter, TNode } from '@nstudio/nativescript-compiler/adapter-api';
import { core, ts, useCore } from './core-api.ts';
import { kotlinHooks, swiftHooks } from './hooks.ts';
import { modules } from './modules.ts';
import { vueComponent, type VueElementRegistration } from './vue.ts';

interface VueRegisteredElement {
  name: string;
  from: string;
  metaCode?: string;
}

const MASON_CONTAINER_META = `{ skipAddToDom: false, insertChild(parent: any, child: any, next?: any) { if (next && typeof parent.insertChild === 'function' && typeof parent.getChildIndex === 'function') { const idx = parent.getChildIndex(next); if (idx >= 0) { parent.insertChild(child, idx); return; } } if (typeof parent.addChild === 'function') parent.addChild(child); else if (typeof parent._addView === 'function') parent._addView(child); }, removeChild(parent: any, child: any) { if (typeof parent.removeChild === 'function') parent.removeChild(child); else if (typeof parent._removeView === 'function') parent._removeView(child); } }`;

/** Resolves a package's installed directory through `app.packageDir` or `app.nodeModules`. */
function resolvePkgDir(app: AppSources, pkg: string): string | null {
  const fromApp = app.packageDir?.(pkg);
  if (fromApp && existsSync(fromApp)) return fromApp;
  const fallback = join(app.nodeModules, pkg);
  return existsSync(fallback) ? fallback : null;
}

/** Annotates untyped parameters of JS function/arrow/method expressions inside a node so it compiles in strict TS. */
function typedMetaLiteral(sf: ts.SourceFile, node: ts.Node): string {
  const edits: { at: number; text: string }[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isParameter(n) && !n.type) edits.push({ at: n.name.getEnd(), text: ': any' });
    ts.forEachChild(n, visit);
  };
  visit(node);
  const start = node.getStart(sf);
  let text = node.getText(sf);
  for (const e of edits.sort((a, b) => b.at - a.at)) {
    const pos = e.at - start;
    text = text.slice(0, pos) + e.text + text.slice(pos);
  }
  return text;
}

/** Scans a MasonKit package's `elements.js` + `web.js` (`@CSSType` decorators and `[['Tag', Class]]` tuples). */
function scanMasonKitElements(app: AppSources, pkg: string, found: Map<string, VueRegisteredElement>): void {
  const pkgDir = resolvePkgDir(app, pkg);
  if (!pkgDir) return;
  const helperFile = [join(pkgDir, 'elements.js'), join(pkgDir, 'elements', 'index.js'), join(pkgDir, 'elements.mjs')].find(existsSync);
  if (!helperFile) return;
  const helperSf = ts.createSourceFile(helperFile, readFileSync(helperFile, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const helperImports = new Map<string, [string, string]>();
  const namespaceImports: { local: string; spec: string }[] = [];
  for (const st of helperSf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    const spec = st.moduleSpecifier.text;
    const from = spec === '.' || spec === './' || spec === './index' ? pkg : spec.startsWith('./') ? `${pkg}/${spec.slice(2).replace(/\.js$/, '')}` : spec;
    const clause = st.importClause;
    if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) {
        helperImports.set(el.name.text, [(el.propertyName ?? el.name).text, from]);
      }
    } else if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
      namespaceImports.push({ local: clause.namedBindings.name.text, spec });
    }
  }
  const seen = new Set<string>();
  const add = (tag: string, name: string, from: string) => {
    const key = tag.toLowerCase();
    if (!key || seen.has(key) || found.has(tag)) return;
    seen.add(key);
    found.set(tag, { name, from, metaCode: MASON_CONTAINER_META });
  };
  for (const ns of namespaceImports) {
    const nsBase = resolve(dirname(helperFile), ns.spec);
    const nsFile = [nsBase, nsBase + '.js', join(nsBase, 'index.js')].find(existsSync);
    if (!nsFile) continue;
    const nsFrom = ns.spec.startsWith('./') ? `${pkg}/${ns.spec.slice(2).replace(/\.js$/, '')}` : ns.spec;
    const nsSf = ts.createSourceFile(nsFile, readFileSync(nsFile, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const visitNs = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === '__decorate' && n.arguments.length >= 2 && ts.isArrayLiteralExpression(n.arguments[0]) && ts.isIdentifier(n.arguments[1])) {
        const clsName = n.arguments[1].text;
        for (const el of n.arguments[0].elements) {
          if (ts.isCallExpression(el) && ts.isIdentifier(el.expression) && el.expression.text === 'CSSType' && el.arguments.length >= 1 && ts.isStringLiteralLike(el.arguments[0])) {
            add(el.arguments[0].text, clsName, nsFrom);
          }
        }
      }
      ts.forEachChild(n, visitNs);
    };
    visitNs(nsSf);
  }
  const visitTuples = (n: ts.Node) => {
    if (ts.isArrayLiteralExpression(n) && n.elements.length === 2 && ts.isStringLiteralLike(n.elements[0]) && ts.isIdentifier(n.elements[1])) {
      const imp = helperImports.get(n.elements[1].text);
      if (imp) add(n.elements[0].text, imp[0], imp[1]);
    }
    ts.forEachChild(n, visitTuples);
  };
  visitTuples(helperSf);
}

/** Scans app sources and imported Vue plugins for `registerElement(...)` and `installMasonKit()` registrations. */
function scanVueElements(app: AppSources): Map<string, VueRegisteredElement> {
  const found = new Map<string, VueRegisteredElement>();
  const scannedPlugins = new Set<string>();

  const scanFile = (text: string, file: string | null, pluginPkg?: string) => {
    const sf = ts.createSourceFile(file ?? 'plugin.js', text, ts.ScriptTarget.Latest, true, file?.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    const imports = new Map<string, [string, string]>();
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
      const spec = st.moduleSpecifier.text;
      const resolvedSpec = pluginPkg && spec.startsWith('.')
        ? (spec === '..' || spec === '../' || spec === '../index' || spec === '../index.js' ? pluginPkg : `${pluginPkg}/${spec.replace(/^\.\.?\//, '').replace(/\.m?js$/, '')}`)
        : spec.startsWith('.') && file
          ? resolve(dirname(file), spec)
          : spec;
      const nb = st.importClause?.namedBindings;
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          imports.set(el.name.text, [(el.propertyName ?? el.name).text, resolvedSpec]);
        }
      }
    }
    const stringArrays = new Map<string, string[]>();
    const stringsOf = (e: ts.Expression): string[] | null => {
      if (ts.isAsExpression(e)) return stringsOf(e.expression);
      if (ts.isIdentifier(e)) return stringArrays.get(e.text) ?? null;
      if (!ts.isArrayLiteralExpression(e)) return null;
      const items: string[] = [];
      for (const el of e.elements) {
        if (ts.isStringLiteralLike(el)) items.push(el.text);
        else if (ts.isSpreadElement(el)) {
          const inner = stringsOf(el.expression);
          if (!inner) return null;
          items.push(...inner);
        } else return null;
      }
      return items;
    };
    const objectOf = (e: ts.Expression): ts.ObjectLiteralExpression | null => {
      if (ts.isObjectLiteralExpression(e)) return e;
      if (!ts.isIdentifier(e)) return null;
      for (const st of sf.statements) {
        if (!ts.isVariableStatement(st) || !(st.declarationList.flags & ts.NodeFlags.Const)) continue;
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === e.text && d.initializer) return objectOf(d.initializer);
      }
      return null;
    };
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st) || !(st.declarationList.flags & ts.NodeFlags.Const)) continue;
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer) {
          const arr = stringsOf(d.initializer);
          if (arr) stringArrays.set(d.name.text, arr);
        }
      }
    }

    const resolveTarget = (resolver: ts.Expression): [string, string] | null => {
      if (!ts.isArrowFunction(resolver) && !ts.isFunctionExpression(resolver)) return null;
      let body: ts.Expression | undefined;
      if (ts.isBlock(resolver.body)) {
        const ret = resolver.body.statements.find(ts.isReturnStatement);
        body = ret?.expression;
      } else {
        body = resolver.body;
      }
      if (!body) return null;
      while (ts.isParenthesizedExpression(body)) body = body.expression;
      if (ts.isIdentifier(body)) {
        return imports.get(body.text) ?? null;
      }
      // `() => require('@pkg').ClassName` or `() => require('../').ClassName`
      if (ts.isPropertyAccessExpression(body) && ts.isCallExpression(body.expression) && ts.isIdentifier(body.expression.expression) && body.expression.expression.text === 'require' && body.expression.arguments.length === 1 && ts.isStringLiteralLike(body.expression.arguments[0])) {
        const rawSpec = body.expression.arguments[0].text;
        const from = pluginPkg && rawSpec.startsWith('.')
          ? (rawSpec === '..' || rawSpec === '../' || rawSpec === '../index' || rawSpec === '../index.js' ? pluginPkg : `${pluginPkg}/${rawSpec.replace(/^\.\.?\//, '').replace(/\.m?js$/, '')}`)
          : rawSpec.startsWith('.') && file
            ? resolve(dirname(file), rawSpec)
            : rawSpec;
        return [body.name.text, from];
      }
      return null;
    };

    const record = (tag: string, target: [string, string], meta: ts.Expression | undefined) => {
      const [name, from] = target;
      if (from === '@nativescript/core' || core.stubbedPlugins.has(core.packageOf(from))) return;
      const obj = meta ? objectOf(meta) : null;
      const metaCode = obj ? typedMetaLiteral(sf, obj) : undefined;
      found.set(tag, { name, from, ...(metaCode ? { metaCode } : {}) });
    };

    const loopTags = new Map<string, string[]>();
    const visit = (n: ts.Node) => {
      if (ts.isForOfStatement(n)) {
        const decl = ts.isVariableDeclarationList(n.initializer) ? n.initializer.declarations[0] : undefined;
        if (decl && ts.isIdentifier(decl.name)) {
          const tags = stringsOf(n.expression);
          if (tags) {
            loopTags.set(decl.name.text, tags);
            ts.forEachChild(n.statement, visit);
            loopTags.delete(decl.name.text);
            return;
          }
        }
      }
      ts.forEachChild(n, visit);
      if (!ts.isCallExpression(n)) return;
      // `installMasonKit()`
      if (ts.isIdentifier(n.expression) && n.expression.text === 'installMasonKit') {
        const imp = imports.get('installMasonKit');
        const pkg = imp ? core.packageOf(imp[1]) : '@triniwiz/nativescript-masonkit';
        scanMasonKitElements(app, pkg, found);
        return;
      }
      const calleeName = ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : '';
      if (calleeName !== 'registerElement') return;
      const [tag, resolver, meta] = n.arguments;
      if (!tag || !resolver) return;
      const target = resolveTarget(resolver);
      if (!target) return;
      if (ts.isStringLiteralLike(tag)) record(tag.text, target, meta);
      else if (ts.isIdentifier(tag) && loopTags.has(tag.text)) {
        for (const t of loopTags.get(tag.text)!) record(t, target, meta);
      }
    };
    visit(sf);

    // Follow `<pkg>/vue` plugin imports from app files.
    if (file) {
      for (const m of text.matchAll(/from\s*['"]((?:@[\w.-]+\/)?[\w.-]+)\/vue['"]/g)) {
        const pkg = m[1];
        if (scannedPlugins.has(pkg) || core.stubbedPlugins.has(pkg)) continue;
        scannedPlugins.add(pkg);
        if (pkg === '@triniwiz/nativescript-masonkit') {
          scanMasonKitElements(app, pkg, found);
        }
        const pkgDir = resolvePkgDir(app, pkg);
        if (!pkgDir) continue;
        const vueEntry = [join(pkgDir, 'vue', 'index.js'), join(pkgDir, 'vue', 'index.mjs'), join(pkgDir, 'vue.js'), join(pkgDir, 'vue', 'index.ts')].find(existsSync);
        if (vueEntry) scanFile(readFileSync(vueEntry, 'utf8'), null, pkg);
      }
    }
  };

  scanFile(app.entryText, app.entry);
  for (const f of app.sources) {
    if (existsSync(f)) scanFile(readFileSync(f, 'utf8'), f);
  }
  return found;
}

/** Collects all element tag keys actually referenced across the compiled component templates. */
function collectUsedElementTags(templates: readonly (readonly TNode[])[]): Set<string> {
  const used = new Set<string>();
  const walk = (nodes: readonly TNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'element') {
        used.add(n.tag);
        walk(n.children);
      } else if (n.kind === 'if') {
        for (const b of n.branches) walk(b.body);
      } else if (n.kind === 'for') {
        walk(n.body);
        if ('fallback' in n && Array.isArray(n.fallback)) walk(n.fallback as readonly TNode[]);
      } else if (n.kind === 'template') {
        walk(n.body);
      }
    }
  };
  for (const t of templates) walk(t);
  return used;
}

/** Extracts top-level startup statements from `app.ts` outside `createApp(...).start()`, or `null` when there are none. */
function vueEntryStartup(entry: string, entryText: string, rootImport: string): string | null {
  const sf = ts.createSourceFile(entry, entryText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const appVars = new Set<string>();
  const isCreateApp = (n: ts.Expression): boolean => {
    let cur = n;
    while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
    if (ts.isCallExpression(cur)) {
      if (ts.isIdentifier(cur.expression) && cur.expression.text === 'createApp') return true;
      if (ts.isPropertyAccessExpression(cur.expression)) return isCreateApp(cur.expression.expression);
    }
    return false;
  };
  const isAppChain = (n: ts.Expression): boolean => {
    let cur = n;
    while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
    if (ts.isIdentifier(cur)) return appVars.has(cur.text);
    if (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) return isAppChain(cur.expression.expression);
    return false;
  };
  const isInstallMasonKit = (n: ts.Expression): boolean => {
    let cur = n;
    while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
    return ts.isCallExpression(cur) && ts.isIdentifier(cur.expression) && cur.expression.text === 'installMasonKit';
  };
  const pendingImports: { spec: string; names: string[]; text: string }[] = [];
  const body: string[] = [];
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) {
      const spec = ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : '';
      if (spec.endsWith('.vue') && st.importClause?.name?.text === rootImport) continue;
      if (spec === 'nativescript-vue' || spec === 'vue') {
        const nb = st.importClause?.namedBindings;
        if (nb && ts.isNamedImports(nb)) {
          const kept = nb.elements.filter((e) => e.name.text !== 'createApp').map((e) => e.getText(sf));
          if (kept.length) pendingImports.push({ spec, names: nb.elements.filter((e) => e.name.text !== 'createApp').map((e) => e.name.text), text: `import { ${kept.join(', ')} } from '${spec}';` });
        }
        continue;
      }
      const names: string[] = [];
      if (st.importClause?.name) names.push(st.importClause.name.text);
      const nb = st.importClause?.namedBindings;
      if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) names.push(el.name.text);
      else if (nb && ts.isNamespaceImport(nb)) names.push(nb.name.text);
      pendingImports.push({ spec, names, text: st.getText(sf) });
      continue;
    }
    if (ts.isVariableStatement(st)) {
      const kept = st.declarationList.declarations.filter((d) => {
        if (ts.isIdentifier(d.name) && d.initializer && isCreateApp(d.initializer)) {
          appVars.add(d.name.text);
          return false;
        }
        return true;
      });
      if (!kept.length) continue;
      if (kept.length === st.declarationList.declarations.length) {
        body.push(st.getText(sf));
        continue;
      }
    }
    if (ts.isExpressionStatement(st) && (isCreateApp(st.expression) || isAppChain(st.expression) || isInstallMasonKit(st.expression))) continue;
    body.push(st.getText(sf));
  }
  if (!body.length) return null;
  const bodyText = body.join('\n');
  // Drop `/vue` plugin imports that were only used in stripped `app.use(...)` / `installMasonKit()`.
  const imports = pendingImports
    .filter((imp) => !imp.spec.endsWith('/vue') || imp.names.some((n) => new RegExp(`\\b${n.replace(/\$/g, '\\$')}\\b`).test(bodyText)))
    .map((imp) => imp.text);
  return [...imports, '', ...body, ''].join('\n');
}

export default function adapter(coreApi: CoreApi): FrameworkAdapter {
  useCore(coreApi);
  return {
    apiVersion: 1,
    name: 'vue',
    packages: ['nativescript-vue', 'vue'],
    behaviour: { schedule: 'microtask', eventScope: 'none', propsOrder: 'post', deferBindings: false, insertion: 'built', listenersAfterBindings: false, effectScope: 'component', checkEveryBinding: 'off', slots: false, rowSignals: 'array', fragments: false, kit: { scope: { template: 'EffectOrder.component' } } },
    reach: 'project',
    swift: swiftHooks,
    kotlin: kotlinHooks,
    modules,
    frontEnd(app) {
      const registered = scanVueElements(app);
      const unique = new Map<string, { name: string; alias: string; from: string }>();
      const usedAliases = new Set<string>();
      const aliasOf = (e: { name: string; from: string }) => {
        const key = `${e.from}\0${e.name}`;
        const existing = unique.get(key);
        if (existing) return existing.alias;
        let alias = e.name;
        let i = 2;
        while (usedAliases.has(alias) || !!core.canonical(alias)) alias = `${e.name}$${i++}`;
        usedAliases.add(alias);
        unique.set(key, { name: e.name, alias, from: e.from });
        return alias;
      };
      const vueElements = new Map<string, VueElementRegistration>();
      for (const [tag, e] of registered) {
        vueElements.set(tag, { tagKey: aliasOf(e), className: e.name });
      }
      const components = app.files.filter((f) => f.endsWith('.vue')).map((f) => vueComponent(f, readFileSync(f, 'utf8'), { elements: vueElements }));
      const rootImport = /createApp\(\s*(\w+)\s*\)/.exec(app.entryText)?.[1];
      const rootFile = rootImport && new RegExp(`import\\s+${rootImport}\\s+from\\s+['"]([^'"]+)['"]`).exec(app.entryText)?.[1];
      if (!rootFile) throw new Error(`${app.entry}: no createApp(Component)`);
      const startup = vueEntryStartup(app.entry, app.entryText, rootImport);
      const overrides = new Map<string, string>();
      const outModules = [...app.sources];

      // Emit `__elements.release.ts` only for registered custom elements actually used in component templates.
      const usedTags = collectUsedElementTags(components.map((c) => c.template));
      const usedEntries = [...registered.entries()].filter(([, e]) => usedTags.has(aliasOf(e)));
      const usedUnique = [...new Map(usedEntries.map(([, e]) => {
        const u = unique.get(`${e.from}\0${e.name}`)!;
        return [u.alias, u] as const;
      })).values()];
      if (usedUnique.length) {
        const file = join(app.appDir, '__elements.release.ts');
        const withMeta = usedEntries.filter(([, e]) => !!e.metaCode);
        const imports = [
          ...(withMeta.length ? ["import { registerElement } from 'nativescript-vue';"] : []),
          ...usedUnique.map((u) => `import { ${u.alias === u.name ? u.name : `${u.name} as ${u.alias}`} } from '${u.from}';`),
        ].join('\n');
        const registrations = withMeta.map(([tag, e]) => `registerElement(${JSON.stringify(tag)}, () => ${aliasOf(e)}, ${e.metaCode});`).join('\n');
        overrides.set(file, `${imports}\n${registrations ? registrations + '\n' : ''}export function $elements(): any[] { return [${usedUnique.map((u) => `new ${u.alias}()`).join(', ')}]; }\n`);
        outModules.push(file);
      }
      if (startup) {
        const entryModule = join(app.appDir, '__vue_entry.release.ts');
        overrides.set(entryModule, startup);
        outModules.push(entryModule);
      }
      return {
        components,
        modules: outModules,
        ...(overrides.size ? { overrides } : {}),
        ...(usedUnique.length ? {
          elementClasses: new Set(usedUnique.map((u) => u.alias)),
          elementTargets: new Map(usedUnique.map((u) => [u.alias, { name: u.name, from: u.from }])),
        } : {}),
        root: basename(rootFile, '.vue'),
      };
    },
  };
}
