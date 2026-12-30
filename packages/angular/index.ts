import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { CoreApi, FrameworkAdapter, TemplateBehaviour } from '@nstudio/nativescript-compiler/adapter-api';
import { angularComponents, angularDirectives, angularPipes, angularRoutes, angularRouteTree, componentsOf, declarableSource, declarablesIn, hostedComponents, routedComponents, selectorElements, type HostedComponent, type Packages, type ViewQuery } from './angular.ts';
import { angularLibraries, libraryDirectives, registeredElements } from './angular-libraries.ts';
import { pruneUnreachableComponents, selectorTokens, stripPrunedRefs, type DiscoveredComponent } from './prune.ts';
import { refuseBaseUses } from './component-bases.ts';
import { useCore } from './core-api.ts';
import { angularEntryModule, kotlinRouteConfig, swiftRouteConfig } from './entry.ts';
import { modules } from './modules.ts';
import { PACKAGE, RUNTIME } from './package.ts';
import { refusals } from './refusals.ts';
import { kotlinHooks } from './kotlin.ts';
import { swiftHooks } from './swift.ts';

/** @angular/common's pipes, NgClass, NgStyle and QueryList as TypeScript the app's components compile with. */
const COMMON = join(RUNTIME, 'angular.ts');
/** The build's own module of `COMMON`, in the app's folder: the components import it by a relative path. */
const COMMON_MODULE = '__angular.release.ts';

/**
 * Angular makes a view in two passes (`passes`), a child component made without its inputs and then given them, appends
 * each view as it is created, runs a template's bindings once its views are built, and re-reads every binding when change detection checks its view
 * (`Check`); an OnPush component is checked only once marked dirty (`check+onPush`). A listener marks its view and the views above it dirty (`markViewDirty`). Views and
 * embedded views order effects, an embedded view refreshed after its declaring view's bindings (`EmbeddedViews`); `ngDoCheck` runs on every
 * check of the view its component or directive is in (`EveryCheck`), `ngAfterContentChecked` and `ngAfterViewChecked`
 * at their points of it (`ContentChecked`, `ViewChecked`); a `@let` is read once per check into its slot (`LetSlot`);
 * `@for` rows read their item and index as signals.
 */
const behaviour: TemplateBehaviour = {
  schedule: 'task', eventScope: 'event+dirtyView', propsOrder: 'pre', deferBindings: true, insertion: 'created', listenersAfterBindings: false,
  effectScope: 'view', checkEveryBinding: 'check+onPush', slots: false, rowSignals: 'array', fragments: true, inputsAfterConstruction: true, passes: true,
  kit: {
    scope: { template: 'EffectOrder.view', region: 'EffectOrder.embedded' },
    currentView: 'EffectOrder.current.view',
    check: 'Check',
    inputChanged: 'Zone.inputChanged',
    directiveHost: 'ElementRef.hosting',
    routerOutlet: { call: 'Router.shared.outlet', primary: 'primary' },
    componentOutlet: 'ComponentOutlet.mount',
    templateOutlet: 'TemplateOutlet.mount',
    structuralScope: 'StructuralDirective.scope',
    embedded: { collect: 'EmbeddedViews.collect', later: 'EmbeddedViews.later' },
    everyCheck: { check: 'EveryCheck', content: 'ContentChecked', view: 'ViewChecked' },
    letSlot: 'LetSlot',
    construct: 'AngularView.construct',
    flushEffects: 'Zone.flushEffects',
    rootScope: 'EffectOrder.root',
  },
};

export default function adapter(core: CoreApi): FrameworkAdapter {
  useCore(core);
  return {
    apiVersion: 1,
    name: 'angular',
    packages: ['@nativescript/angular', '@angular/*'],
    behaviour,
    reach: 'entry',
    swift: swiftHooks,
    kotlin: kotlinHooks,
    modules,
    runtimeRoots: [RUNTIME],
    runtimeModules: [COMMON_MODULE],
    package: PACKAGE,
    kit: { apple: 'kit-apple', android: 'kit-android/main', androidGenerated: 'kit-android/fromcore' },
    refusals,
    frontEnd(app) {
      const read = (f: string) => readFileSync(f, 'utf8');
      const { sources, entry, entryText, appDir, platform } = app;
      const packages: Packages = app.packageDir ? (pkg) => app.packageDir!(pkg) : app.nodeModules;
      // The Angular components of plugins the app imports (`<package>/angular`), compiled from their source with the app's.
      const libraries = angularLibraries(sources, packages, app.plugins, app.replacedPackages, platform);
      sources.push(...libraries);
      const selectors = new Map<string, string>();
      const selectorCandidates = new Map<string, { name: string; file: string }[]>();
      const usedComponentNames = new Set<string>();
      const componentUniqueNames = new Map<string, string>();
      const hosts: HostedComponent[] = [];
      const componentSlots = new Map<string, string[]>();
      const componentContentQueries = new Map<string, { file: string; queries: ViewQuery[] }>();
      const componentInputs = new Map<string, Set<string>>();
      const componentValueAccessors = new Set<string>();
      const discoveredComponents: DiscoveredComponent[] = [];
      for (const f of sources) {
        const text = read(f);
        const found = componentsOf(f, text);
        for (const c of found) {
          let unique = c.name;
          if (usedComponentNames.has(unique)) {
            let n = 2;
            while (usedComponentNames.has(`${c.name}_${n}`)) n++;
            unique = `${c.name}_${n}`;
          }
          usedComponentNames.add(unique);
          componentUniqueNames.set(`${f}\0${c.name}`, unique);
          const tok = c.selector ? selectorTokens(c.selector) : { tags: [], attrs: [] };
          discoveredComponents.push({ name: c.name, file: resolve(f), tags: tok.tags, attrs: tok.attrs, template: c.template ?? '' });
          for (const tag of c.selector ? selectorElements(c.selector) : []) {
            selectors.set(tag, unique);
            const list = selectorCandidates.get(tag) ?? [];
            list.push({ name: unique, file: resolve(f) });
            selectorCandidates.set(tag, list);
          }
          if (c.slots?.length) componentSlots.set(unique, c.slots);
          if (c.contentQueries?.length) componentContentQueries.set(unique, { file: f, queries: c.contentQueries });
          if (c.inputs?.size) componentInputs.set(unique, c.inputs);
          if (c.providesValueAccessor) componentValueAccessors.add(unique);
        }
        if (found.length) hosts.push(...hostedComponents(f, text));
      }
      const hasAmbiguousSelector = [...selectorCandidates.values()].some((list) => list.length > 1);
      const fileOfImport = (from: string, spec: string): string | undefined => {
        const base = spec.startsWith('.') ? join(dirname(from), spec) : app.aliased?.(spec);
        return base === undefined ? undefined : [base + '.ts', join(base, 'index.ts'), base].find((p) => existsSync(p));
      };
      const selectorsFor = (file: string, text: string): Map<string, string> => {
        if (!hasAmbiguousSelector) return selectors;
        const importedFiles = new Set<string>([resolve(file)]);
        for (const m of text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
          const target = fileOfImport(file, m[1]);
          if (target) importedFiles.add(resolve(target));
        }
        const scoped = new Map(selectors);
        for (const [tag, list] of selectorCandidates) {
          if (list.length < 2) continue;
          const match = list.find((c) => importedFiles.has(c.file));
          if (match) scoped.set(tag, match.name);
        }
        return scoped;
      };
      // The configuration the entry provides, lazy routes followed into their files; else one routes file read flat.
      const tree = angularRouteTree(entry, read, app.aliased);
      const routesFile = tree ? undefined : sources.find((f) => /Routes\b/.test(read(f)) && /component:/.test(read(f)));
      const { routes, initial } = routesFile ? angularRoutes(read(routesFile), routesFile) : { routes: [], initial: '/' };
      const routeFiles = new Set([...(tree?.files ?? []), ...(routesFile ? [routesFile] : [])]);
      let root = /bootstrapApplication\(\s*(\w+)/.exec(entryText)?.[1] ?? '';
      const appModule = /bootstrapModule\(\s*(\w+)/.exec(entryText)?.[1];
      if (!root && appModule) {
        const declaring = sources.map(read).find((t) => new RegExp(`class\\s+${appModule}\\b`).test(t));
        root = (declaring && /bootstrap:\s*\[\s*(\w+)/.exec(declaring)?.[1]) ?? '';
      }
      if (!root) throw new Error(`${entry}: no bootstrapApplication(Component) or bootstrapModule(AppModule) with a bootstrap component`);
      const routed = new Set(tree ? routedComponents(tree.routes) : routes.map((r) => r.component));
      const { prunedFiles, prunedNames } = pruneUnreachableComponents(sources, entry, entryText, root, routed, routeFiles, discoveredComponents, read);
      const liveSources = prunedFiles.size ? sources.filter((f) => !prunedFiles.has(resolve(f))) : sources;
      // Tags the entry registers too (`registerElement('Glass', …)` in main.ts, before the app bootstraps).
      const elements = registeredElements([...(entry && !liveSources.includes(entry) ? [entry] : []), ...liveSources], packages);
      // Angular 22 checks with zone.js only when the app provides it (`provideZoneChangeDetection`, or @nativescript/angular's
      // `provideNativeScriptNgZone`, which is `_internalProvideZoneChangeDetection` with its own NgZone) and not `provideZonelessChangeDetection`.
      const texts = [entryText, ...liveSources.map(read)];
      const zone = texts.some((t) => /\bprovide(ZoneChangeDetection|NativeScriptNgZone)\(/.test(t)) && !texts.some((t) => /\bprovideZonelessChangeDetection\(/.test(t));
      // The pipes templates name: the app's and its libraries' `@Pipe` classes, published Angular library pipes (`ɵɵPipeDeclaration`), and @angular/common's.
      const pipes = angularPipes([...(entry && !liveSources.includes(entry) ? [entry] : []), ...liveSources], read, packages);
      // The app's own directives, and those of the plugins' Angular entries compiled as their source: a library's whose
      // components compile with the app's are written against the view internals a compiled template replaces.
      const pluginDirectives = libraryDirectives([...(entry && !liveSources.includes(entry) ? [entry] : []), ...liveSources], packages, app.plugins, app.replacedPackages, libraries, read);
      const directives = [...angularDirectives(liveSources.filter((f) => !libraries.includes(f)), read), ...pluginDirectives.directives];
      // What each NgModule declares, imports and exports: a component's directives are those in its scope.
      const ngModuleNames = new Map([...pluginDirectives.modules, ...sources.flatMap((f) => [...declarablesIn(f, read(f), !libraries.includes(f)).modules])]);
      const runtimeModule = join(appDir, COMMON_MODULE);
      refuseBaseUses(liveSources, undefined, app.aliased);
      const uniqueElements = new Map<string, { name: string; alias: string; from: string }>();
      const usedElementAliases = new Set<string>();
      const aliasOf = (e: { name: string; from: string }) => {
        const key = `${e.from}\0${e.name}`;
        const existing = uniqueElements.get(key);
        if (existing) return existing.alias;
        let alias = e.name;
        let i = 2;
        while (usedElementAliases.has(alias) || !!core.canonical(alias)) alias = `${e.name}$${i++}`;
        usedElementAliases.add(alias);
        uniqueElements.set(key, { name: e.name, alias, from: e.from });
        return alias;
      };
      for (const [, e] of elements) if (e.from !== '@nativescript/core') aliasOf(e);
      const components = liveSources.flatMap((f) => {
        const text = read(f);
        const compiled = angularComponents(f, text, selectorsFor(f, text), { platform, pipes, runtimeModule, directives, ngModules: ngModuleNames, hosts, componentSlots, componentContentQueries, componentInputs, componentValueAccessors, aliased: app.aliased, elements: new Map([...elements].map(([tag, e]) => [tag, e.from === '@nativescript/core' ? e.name : aliasOf(e)])), elementMeta: new Map([...elements].flatMap(([tag, e]) => (e.meta === undefined || (e.meta === null && e.fromApp) ? [] : [[tag, e.meta] as const]))) });
        for (const c of compiled) {
          const unique = componentUniqueNames.get(`${f}\0${c.name}`);
          if (unique && unique !== c.name) {
            c.source = c.source.replace(new RegExp(`\\bclass\\s+${c.name}\\b`), `class ${unique}`) + `\nexport { ${unique} as ${c.name} };\n`;
            c.name = unique;
          }
        }
        return compiled;
      });
      for (const c of components) c.page = routed.has(c.name);
      const overrides = new Map<string, string>();
      // The classes of registered tags, imported where the build can reach them: route files, which only configure, are not compiled.
      const nonCoreElements = [...elements.entries()].filter(([, e]) => e.from !== '@nativescript/core');
      if (nonCoreElements.length) {
        const file = join(appDir, '__elements.release.ts');
        const entries = nonCoreElements;
        const withMeta = entries.filter(([, e]) => !!e.metaCode);
        const imports = [
          ...(withMeta.length ? ["import { registerElement } from '@nativescript/angular';"] : []),
          ...[...uniqueElements.values()].map((u) => `import { ${u.alias === u.name ? u.name : `${u.name} as ${u.alias}`} } from '${u.from}';`),
        ].join('\n');
        const registrations = withMeta.map(([tag, e]) => `registerElement(${JSON.stringify(tag)}, () => ${aliasOf(e)}, ${e.metaCode});`).join('\n');
        overrides.set(file, `${imports}\n${registrations ? registrations + '\n' : ''}export function $elements(): any[] { return [${[...uniqueElements.values()].map((u) => `new ${u.alias}()`).join(', ')}]; }\n`);
      }
      const modules = [...liveSources.filter((f) => !routeFiles.has(f) && !components.some((c) => c.file === f.replace(/\.ts$/, '.release.ts'))), ...(nonCoreElements.length ? [join(appDir, '__elements.release.ts')] : [])];
      // Route files only configure and are not compiled; their guards are, each file's in a module of its own.
      (tree?.guards ?? []).forEach((g, i) => {
        const file = join(appDir, `__routes${i}.release.ts`);
        overrides.set(file, g.source(appDir, platform));
        modules.push(file);
      });
      if (components.some((c) => 'usesRuntime' in c && c.usesRuntime)) {
        overrides.set(runtimeModule, read(COMMON));
        modules.push(runtimeModule);
      }
      // `@Pipe` and `@Directive` classes without their decorators, made through the `$create` that injects their constructor's parameters.
      // Also strip NgModule `declarations`/`exports` and barrel re-exports referencing pruned unreachable components.
      for (const f of modules) {
        if (overrides.has(f)) continue;
        let text = read(f);
        let changed = false;
        if (prunedFiles.size) {
          const stripped = stripPrunedRefs(f, text, prunedFiles, prunedNames, app.aliased);
          if (stripped !== null) { text = stripped; changed = true; }
        }
        const declarable = declarableSource(f, text);
        if (declarable) { text = declarable; changed = true; }
        if (changed) overrides.set(f, text);
      }
      // The entry's own statements (an app delegate, a keyboard setup) run after the modules it imports, the bootstrap call aside.
      const entryModule = angularEntryModule(entry, entryText, routeFiles, components, app.aliased);
      if (entryModule) {
        overrides.set(entry, entryModule);
        modules.push(entry);
      }
      const hasComponentOutlet = (() => {
        const visit = (nodes: readonly { kind: string; children?: unknown[]; body?: unknown[]; branches?: { body: unknown[] }[]; fallback?: unknown[]; slots?: Record<string, unknown[]> }[]): boolean =>
          nodes.some((n) =>
            n.kind === 'componentOutlet'
            || (Array.isArray(n.children) && visit(n.children as typeof nodes))
            || (Array.isArray(n.body) && visit(n.body as typeof nodes))
            || (Array.isArray(n.branches) && n.branches.some((b) => visit(b.body as typeof nodes)))
            || (Array.isArray(n.fallback) && visit(n.fallback as typeof nodes))
            || (!!n.slots && Object.values(n.slots).some((s) => visit(s as typeof nodes))));
        return components.some((c) => visit(c.template));
      })();
      const zoneEnabled = zone ? '        Zone.enabled = true\n' : '';
      return {
        components,
        modules,
        overrides,
        root,
        behaviour,
        elementClasses: new Set([...uniqueElements.values()].map((u) => u.alias)),
        elementTargets: new Map([...uniqueElements.values()].map((u) => [u.alias, { name: u.name, from: u.from }])),
        entry: {
          swift: (ctx) => {
            const outlets = hasComponentOutlet
              ? [...ctx.components.entries()]
                  .filter(([, info]) => !(info.props ?? []).some((p) => !(info.optional ?? []).includes(p)))
                  .map(([name, info]) => {
                    const cls = ctx.className(name);
                    const make = `try AngularView.construct { ${info.initThrows ? 'try ' : ''}${cls}() }`;
                    const body = info.fragment ? `try ${make}.${info.members.render}(into: region)` : `region.set([try ${make}.${info.members.render}()])`;
                    return `        ComponentOutlet.register(${cls}.self) { region, _ in ${body} }\n`;
                  })
                  .join('')
              : '';
            return {
              setup: zoneEnabled,
              beforeRoot: outlets + (tree
                ? `        Router.shared.config = ${swiftRouteConfig(tree.routes, '        ', ctx)}\n`
                : `        Router.shared.routes = [${routes.map((r) => `Route(${JSON.stringify(r.path)}) { ${ctx.rootView(r.component, `try AngularView.construct { ${ctx.components.get(r.component)?.initThrows ? 'try ' : ''}${ctx.className(r.component)}() }.${ctx.components.get(r.component)!.members.render}()`)} }`).join(', ')}]\n        Router.shared.initial = ${JSON.stringify(initial)}\n`),
            };
          },
          kotlin: (ctx) => {
            const outlets = hasComponentOutlet
              ? [...ctx.components.entries()]
                  .filter(([, info]) => !(info.props ?? []).some((p) => !(info.optional ?? []).includes(p)))
                  .map(([name, info]) => {
                    const cls = ctx.className(name);
                    const make = `AngularView.construct { ${cls}() }`;
                    const body = info.fragment ? `${make}.${info.members.render}(region)` : `region.set(listOf(${make}.${info.members.render}()))`;
                    return `        ComponentOutlet.register(${cls}::class.java) { region, _ -> ${body} }\n`;
                  })
                  .join('')
              : '';
            return {
              setup: zoneEnabled,
              beforeRoot: outlets + (tree
                ? `        Router.shared.config = ${kotlinRouteConfig(tree.routes, '        ', ctx)}\n`
                : `        Router.shared.routes = listOf(${routes.map((r) => `Route(${ctx.string(r.path)}) { ${ctx.rootView(r.component, `AngularView.construct { ${r.component}() }.${ctx.components.get(r.component)!.members.render}()`)} }`).join(', ')})\n        Router.shared.initial = ${ctx.string(initial)}\n`),
            };
          },
        },
      };
    },
  };
}
