import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ts } from './core-api.ts';

export interface DiscoveredComponent {
  name: string;
  file: string;
  tags: string[];
  attrs: string[];
  template: string;
}

/** Extracts element tag names and `[attr]` names from an Angular component selector string. */
export function selectorTokens(selector: string): { tags: string[]; attrs: string[] } {
  const tags: string[] = [];
  const attrs: string[] = [];
  for (const part of selector.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const tag = /^[A-Za-z][A-Za-z0-9_-]*/.exec(trimmed)?.[0];
    if (tag) tags.push(tag.toLowerCase());
    for (const m of trimmed.matchAll(/\[([A-Za-z][A-Za-z0-9_-]*)/g)) attrs.push(m[1]);
  }
  return { tags, attrs };
}

/** Whether a file's top-level runtime value declarations are exclusively `@Component` classes. */
function isPureComponentFile(file: string, text: string): boolean {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  let hasComp = false;
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) || ts.isExportDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEmptyStatement(st)) continue;
    if (ts.isClassDeclaration(st)) {
      const decs = ts.canHaveDecorators(st) ? ts.getDecorators(st) ?? [] : [];
      if (decs.some((d) => ts.isCallExpression(d.expression) && d.expression.expression.getText(sf) === 'Component')) {
        hasComp = true;
        continue;
      }
      if ((ts.getModifiers(st) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return false;
      continue;
    }
    if ((ts.getModifiers(st as ts.HasModifiers) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return false;
  }
  return hasComp;
}

/** Returns identifiers referenced in executable/runtime positions of `text`, ignoring imports, re-exports, pure identifier arrays, and `@NgModule({ declarations, exports })`. */
function runtimeIdentifierRefs(file: string, text: string, candidateNames: ReadonlySet<string>): Set<string> {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const refs = new Set<string>();
  const isPureIdArray = (e: ts.Expression): boolean => {
    while (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
    return ts.isArrayLiteralExpression(e) && e.elements.every((el) => ts.isIdentifier(el) || (ts.isSpreadElement(el) && ts.isIdentifier(el.expression)));
  };
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
    if (ts.isVariableStatement(n) && n.declarationList.declarations.every((d) => !d.initializer || isPureIdArray(d.initializer))) return;
    if (ts.isPropertyAssignment(n) && (n.name.getText(sf) === 'declarations' || n.name.getText(sf) === 'exports')) {
      const obj = n.parent;
      const call = obj?.parent;
      if (ts.isObjectLiteralExpression(obj) && ts.isCallExpression(call) && call.expression.getText(sf) === 'NgModule') return;
    }
    if (ts.isIdentifier(n) && candidateNames.has(n.text)) {
      const p = n.parent;
      const isDeclName = (ts.isClassDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p)) && p.name === n;
      const isMember = ts.isPropertyAccessExpression(p) && p.name === n;
      if (!isDeclName && !isMember) refs.add(n.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return refs;
}

/**
 * Computes the set of unreachable pure-`@Component` files: components that are neither the bootstrap root, nor routed,
 * nor referenced in runtime code outside NgModule `declarations`/`exports` and component-array barrels, nor matched by
 * selector in any reachable component's template.
 */
export function pruneUnreachableComponents(
  sources: readonly string[],
  entry: string,
  entryText: string,
  root: string,
  routed: ReadonlySet<string>,
  routeFiles: ReadonlySet<string>,
  discovered: readonly DiscoveredComponent[],
  read: (file: string) => string,
): { prunedFiles: Set<string>; prunedNames: Set<string> } {
  if (!root || !discovered.length) return { prunedFiles: new Set(), prunedNames: new Set() };
  const byFile = new Map<string, DiscoveredComponent[]>();
  const byName = new Map<string, Set<string>>();
  const byTag = new Map<string, Set<string>>();
  const byAttr = new Map<string, Set<string>>();
  const allCompNames = new Set<string>();
  for (const c of discovered) {
    allCompNames.add(c.name);
    (byFile.get(c.file) ?? byFile.set(c.file, []).get(c.file)!).push(c);
    (byName.get(c.name) ?? byName.set(c.name, new Set()).get(c.name)!).add(c.file);
    for (const t of c.tags) (byTag.get(t) ?? byTag.set(t, new Set()).get(t)!).add(c.file);
    for (const a of c.attrs) (byAttr.get(a) ?? byAttr.set(a, new Set()).get(a)!).add(c.file);
  }

  const reachable = new Set<string>();
  const queue: string[] = [];
  const markFile = (f: string) => {
    if (reachable.has(f) || !byFile.has(f)) return;
    reachable.add(f);
    queue.push(f);
  };
  const markName = (name: string) => {
    for (const f of byName.get(name) ?? []) markFile(f);
  };

  markName(root);
  for (const r of routed) markName(r);

  // Any component referenced in executable code of entry or non-component modules is reachable (e.g. showModal(Comp)).
  for (const n of runtimeIdentifierRefs(entry, entryText, allCompNames)) markName(n);
  for (const f of sources) {
    if (byFile.has(f) || routeFiles.has(f)) continue;
    const text = read(f);
    // Quick text pre-filter before AST parse.
    if (!/\w/.test(text)) continue;
    for (const n of runtimeIdentifierRefs(f, text, allCompNames)) markName(n);
  }

  // Transitive closure across reachable components' templates and executable class code.
  while (queue.length) {
    const f = queue.pop()!;
    const text = read(f);
    for (const n of runtimeIdentifierRefs(f, text, allCompNames)) markName(n);
    for (const c of byFile.get(f) ?? []) {
      const tpl = c.template;
      if (!tpl) continue;
      for (const m of tpl.matchAll(/<([A-Za-z][A-Za-z0-9_-]*)\b/g)) {
        for (const target of byTag.get(m[1].toLowerCase()) ?? []) markFile(target);
      }
      if (byAttr.size) {
        for (const [attr, targets] of byAttr) {
          if (tpl.includes(attr)) for (const target of targets) markFile(target);
        }
      }
    }
  }

  const prunedFiles = new Set<string>();
  const prunedNames = new Set<string>();
  for (const [f, list] of byFile) {
    if (reachable.has(f)) continue;
    if (!isPureComponentFile(f, read(f))) continue;
    prunedFiles.add(f);
    for (const c of list) prunedNames.add(c.name);
  }
  return { prunedFiles, prunedNames };
}

/**
 * Rewrites a non-pruned module file (NgModule or barrel) so it does not import or re-export pruned component files:
 * strips `declarations` / `exports` from `@NgModule(...)`, removes pruned elements from identifier arrays, drops
 * `export * from` targeting pruned files, and removes imports whose targets are pruned or no longer referenced.
 */
export function stripPrunedRefs(
  file: string,
  text: string,
  prunedFiles: ReadonlySet<string>,
  prunedNames: ReadonlySet<string>,
  aliased?: (spec: string) => string | undefined,
): string | null {
  if (!prunedFiles.size) return null;
  const resolveSpec = (spec: string): string | undefined => {
    const base = spec.startsWith('.') ? resolve(dirname(file), spec) : aliased?.(spec);
    if (!base) return undefined;
    return [base, base + '.ts', join(base, 'index.ts')].find((p) => existsSync(p));
  };
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const edits: { start: number; end: number; text: string }[] = [];
  let hasNgModule = false;
  const prunedImported = new Set<string>();

  const removeFromList = (list: ts.NodeArray<ts.Node>, drop: Set<ts.Node>) => {
    if (!drop.size) return;
    if (drop.size === list.length) {
      let end = list[list.length - 1].getEnd();
      const comma = /^\s*,/.exec(text.slice(end));
      if (comma) end += comma[0].length;
      edits.push({ start: list[0].getStart(sf), end, text: '' });
      return;
    }
    for (let i = 0; i < list.length; i++) {
      if (!drop.has(list[i])) continue;
      let nextKept = i + 1;
      while (nextKept < list.length && drop.has(list[nextKept])) nextKept++;
      if (nextKept < list.length) {
        edits.push({ start: list[i].getStart(sf), end: list[nextKept].getStart(sf), text: '' });
        i = nextKept - 1;
      } else {
        let prevKept = i - 1;
        while (prevKept >= 0 && drop.has(list[prevKept])) prevKept--;
        edits.push({ start: prevKept >= 0 ? list[prevKept].getEnd() : list[i].getStart(sf), end: list[list.length - 1].getEnd(), text: '' });
        break;
      }
    }
  };

  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const target = resolveSpec(st.moduleSpecifier.text);
      if (target && prunedFiles.has(resolve(target))) {
        const c = st.importClause;
        if (c?.name) prunedImported.add(c.name.text);
        if (c?.namedBindings && ts.isNamedImports(c.namedBindings)) {
          for (const el of c.namedBindings.elements) prunedImported.add(el.name.text);
        }
        edits.push({ start: st.getStart(sf), end: st.getEnd(), text: '' });
      }
      continue;
    }
    if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      const target = resolveSpec(st.moduleSpecifier.text);
      if (target && prunedFiles.has(resolve(target))) {
        edits.push({ start: st.getStart(sf), end: st.getEnd(), text: '' });
      }
      continue;
    }
    if (ts.isClassDeclaration(st)) {
      for (const d of ts.canHaveDecorators(st) ? ts.getDecorators(st) ?? [] : []) {
        if (!ts.isCallExpression(d.expression) || d.expression.expression.getText(sf) !== 'NgModule') continue;
        hasNgModule = true;
        const arg = d.expression.arguments[0];
        if (!arg || !ts.isObjectLiteralExpression(arg)) continue;
        const drop = new Set<ts.Node>();
        for (const p of arg.properties) {
          if (ts.isPropertyAssignment(p) && (p.name.getText(sf) === 'declarations' || p.name.getText(sf) === 'exports')) drop.add(p);
        }
        removeFromList(arg.properties, drop);
      }
    }
  }

  // Drop pruned identifiers from top-level pure identifier arrays (e.g. `export const UI_COMPONENTS = [...]`).
  const allDroppedNames = new Set([...prunedNames, ...prunedImported]);
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      if (!d.initializer) continue;
      let init: ts.Expression = d.initializer;
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
      if (!ts.isArrayLiteralExpression(init)) continue;
      const drop = new Set<ts.Node>();
      for (const el of init.elements) {
        if (ts.isIdentifier(el) && allDroppedNames.has(el.text)) drop.add(el);
      }
      if (drop.size) removeFromList(init.elements, drop);
    }
  }

  if (!edits.length) return null;
  let out = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }

  // In `@NgModule` files, drop imports whose bindings became unused after stripping `declarations`/`exports` (e.g. `UI_COMPONENTS`).
  if (hasNgModule) {
    const sf2 = ts.createSourceFile(file, out, ts.ScriptTarget.Latest, true);
    const used = new Set<string>();
    const scanUsed = (n: ts.Node) => {
      if (ts.isImportDeclaration(n)) return;
      if (ts.isIdentifier(n)) used.add(n.text);
      ts.forEachChild(n, scanUsed);
    };
    scanUsed(sf2);
    const impEdits: { start: number; end: number; text: string }[] = [];
    for (const st of sf2.statements) {
      if (!ts.isImportDeclaration(st) || !st.importClause || st.importClause.isTypeOnly) continue;
      const c = st.importClause;
      const names: string[] = [];
      if (c.name) names.push(c.name.text);
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) names.push(c.namedBindings.name.text);
      if (c.namedBindings && ts.isNamedImports(c.namedBindings)) {
        for (const el of c.namedBindings.elements) names.push(el.name.text);
      }
      if (names.length && names.every((n) => !used.has(n))) {
        impEdits.push({ start: st.getStart(sf2), end: st.getEnd(), text: '' });
      }
    }
    for (const e of impEdits.sort((a, b) => b.start - a.start)) {
      out = out.slice(0, e.start) + e.text + out.slice(e.end);
    }
  }
  return out;
}
