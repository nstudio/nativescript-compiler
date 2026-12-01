import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ts } from './core-api.ts';

const packageNameCache = new Map<string, string | null>();

/** Package name declared by the nearest enclosing package.json of `fileName`, cached by folder. */
function packageNameOf(fileName: string): string | null {
  let dir = dirname(fileName);
  const visited: string[] = [];
  for (let i = 0; i < 6 && dir && dirname(dir) !== dir; i++, dir = dirname(dir)) {
    const cached = packageNameCache.get(dir);
    if (cached !== undefined) {
      for (const v of visited) packageNameCache.set(v, cached);
      return cached;
    }
    visited.push(dir);
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      let name: string | null = null;
      try {
        const parsed = JSON.parse(readFileSync(manifest, 'utf8'));
        if (typeof parsed?.name === 'string') name = parsed.name;
      } catch {
        /* ignore malformed manifest */
      }
      for (const v of visited) packageNameCache.set(v, name);
      return name;
    }
  }
  for (const v of visited) packageNameCache.set(v, null);
  return null;
}

interface TextEdit {
  start: number;
  end: number;
  text: string;
}

function applyEdits(text: string, edits: TextEdit[]): string {
  if (!edits.length) return text;
  let out = text;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  return out;
}

function preserveLines(orig: string, replacement: string): string {
  const origLines = (orig.match(/\n/g) ?? []).length;
  const newLines = (replacement.match(/\n/g) ?? []).length;
  return replacement + (origLines > newLines ? '\n'.repeat(origLines - newLines) : '');
}

/**
 * Lowers Effect v4 and `@effect/ui` TypeScript idioms into static forms that
 * `@nstudio/nativescript-compiler`'s Swift and Kotlin backends compile directly:
 *
 * 1. `class Foo extends (Context|Command|Query).Service<...>()(...) { static ... }`
 *    -> nominal `interface Foo` + `const Foo = ...` singleton with static members attached.
 * 2. `class Foo extends (Data.)?TaggedError("Tag")<Fields>` and
 *    `class Foo extends (Data.)?TaggedClass("Tag")<Fields>`
 *    -> concrete subclasses of `Data.Error` / `Data.Class` with typed stored fields.
 * 3. Effect & `@effect/ui` library internals that rely on dynamic JS-engine idioms
 *    (`Pipeable.Class` / `YieldableError` IIFEs, `Function.dual` `arguments`,
 *    `Reflect.ownKeys` / `Reflect.get`, `SharedArrayBuffer` guards, local service
 *    subclasses inside factories, `new Array(n)` untyped slots).
 */
export function transformEffectSource(code: string, fileName: string): string {
  const norm = fileName.replace(/\\/g, '/');
  let out = code;
  if (norm.includes('/effect/src/')) out = transformEffectLib(out, norm);
  else if (norm.includes('/@effect/ui/src/')) out = transformEffectUiLib(out, norm);
  else if (norm.includes('/nativescript-masonkit/')) {
    if (out.includes('NativeScript.Mason')) {
      // Windows-only dead code inside shared masonkit common.ts (`_windowsCreateAnonymousText`, `windowsBreakRun`)
      out = out.replace(/\bnew NativeScript\.Mason\.\w+\([^)]*\)/g, '(undefined as any)').replace(/\bNativeScript\.Mason\.\w+/g, 'any');
    }
    if (/\/nativescript-masonkit\/common\.(?:ts|js)$/.test(norm)) {
      // `objc!Mason.d.ts` omits `setMeasureForViewBlock`, `mason_addEventListener`, and `mason_removeEventListenerId`
      // even though `Mason-Swift.h` exports them with ObjC block parameters; typing the receivers lets Swift emit
      // direct typed ObjC-block calls instead of dynamic `objc_msgSend` (which skips `@?` block arguments).
      const decls: string[] = [];
      if (out.includes('setMeasureForViewBlock')) {
        decls.push('interface NSCMason { setMeasureForViewBlock(view: any, block: (knownW: number, knownH: number, availW: number, availH: number) => any): void; }');
        out = out.replace(
          /const mason = native\?\.mason \?\? native\?\.node\?\.mason;\s*if \(typeof mason\?\.setMeasureForViewBlock !== 'function'\) return;/,
          'const mason = (native?.mason ?? native?.node?.mason) as NSCMason | undefined;\n    if (!mason) return;',
        );
      }
      if (out.includes('mason_addEventListener')) {
        decls.push('interface NSObject { mason_addEventListener(event: string, listener: (event: any) => void): any; mason_removeEventListenerId(event: string, id: any): boolean; }');
        out = out
          .replace(/this\._view\.mason_addEventListener\(/g, '(this._view as NSObject).mason_addEventListener(')
          .replace(/this\._view\.mason_removeEventListenerId\(/g, '(this._view as NSObject).mason_removeEventListenerId(');
      }
      if (decls.length) {
        out = `declare global { ${decls.join(' ')} }\n` + out;
      }
    }
    if (/\/nativescript-masonkit\/style\.(?:ts|js)$/.test(norm)) {
      out = out
        .replace(/private view_: View;/, 'private view_: any;')
        .replace(/static fromView\(view: View, nativeView\)/, 'static fromView(view: any, nativeView)')
        .replace(/static fromPseudo\(pseudo: string, view: View, nativeView\)/, 'static fromPseudo(pseudo: string, view: any, nativeView)')
        .replace(/get view\(\): View \{/, 'get view(): any {')
        .replace(
          /\{\s*\.\.\.coreLayout,\s*\.\.\.masonLayout\s*\}/,
          '{ toDevicePixels: coreLayout.toDevicePixels, toDeviceIndependentPixels: coreLayout.toDeviceIndependentPixels, getDisplayDensity: coreLayout.getDisplayDensity, makeMeasureSpec: coreLayout.makeMeasureSpec, getMeasureSpecMode: coreLayout.getMeasureSpecMode, getMeasureSpecSize: coreLayout.getMeasureSpecSize, round: coreLayout.round, ...masonLayout }',
        );
    }
  } else if (norm.includes('/nativescript-effect-ui/') || packageNameOf(fileName) === '@nstudio/nativescript-effect-ui') {
    if (out.includes("import('@nativescript/core')")) {
      out =
        `import { Application, Utils } from '@nativescript/core';\n` +
        out
          .replace(/void import\('@nativescript\/core'\)\.then\(\(\{\s*Application,\s*Utils\s*\}\)\s*=>\s*\{/g, 'void Promise.resolve().then(() => {')
          .replace(/const\s*\{\s*Application,\s*Utils\s*\}\s*=\s*yield\*\s*Effect\.promise\(\(\)\s*=>\s*import\('@nativescript\/core'\)\);/g, '')
          .replace(/import\('@nativescript\/core'\)/g, 'Promise.resolve({ Application, Utils })');
    }
    if (norm.endsWith('/native/Native.ts')) {
      out = out.replace(/Record<string,\s*NativeElement<any,\s*any,\s*any,\s*any,\s*any>>/g, 'Record<string, any>');
    }
    if (norm.endsWith('/platform/intl.ts')) {
      // V8-without-ICU polyfill (`Date.prototype` / `Number.prototype` monkey-patching) is unnecessary under native Swift/Kotlin compilation.
      return `export interface IntlBackend {}\nexport interface IntlPolyfillTarget {}\nexport interface IntlPolyfillReport { readonly dateTimeFormat: boolean; readonly numberFormat: boolean; readonly dateToLocale: boolean; readonly numberToLocale: boolean; }\nexport function createIntlPolyfill(_backend: IntlBackend): any { return {}; }\nexport function installIntlPolyfillWith(_backend: IntlBackend, _options?: any): IntlPolyfillReport { return { dateTimeFormat: false, numberFormat: false, dateToLocale: false, numberToLocale: false }; }\nexport function installIntlPolyfill(): void {}\n`;
    }
    if (norm.endsWith('/platform/intl-mapping.ts')) {
      out = out.replace(/\bObject\(options\)/g, '(typeof options === "object" && options !== null ? options : {})');
    }
    if (norm.endsWith('/mason/svg.ts')) {
      const cut = out.indexOf('\nconst isApple = (): boolean =>');
      if (cut >= 0) {
        out =
          out.slice(0, cut) +
          `\n@CSSType('svg')\nclass MasonSvgElement extends Div {\n  _svgTree: SvgNode | undefined;\n  setSvgTree(root: SvgNode): void {\n    this._svgTree = root;\n  }\n}\nexport function createSvgElementClass(): ElementConstructor {\n  return MasonSvgElement as unknown as ElementConstructor;\n}\n`;
      }
    }
    if (norm.endsWith('/mason/video.ts')) {
      const cut = out.indexOf('\nconst isApple = (): boolean =>');
      if (cut >= 0) {
        out =
          out.slice(0, cut) +
          `\n@CSSType('video')\nclass MasonVideoElement extends Div {\n  setSources(_sources: ReadonlyArray<VideoSource>): void {}\n  play(): void {}\n  pause(): void {}\n}\nexport function createVideoElementClass(): ElementConstructor {\n  return MasonVideoElement as unknown as ElementConstructor;\n}\n`;
      }
    }
    if (norm.endsWith('/mason/elements.ts')) {
      out = out
        .replace(
          /class MasonAnchor extends \(A as unknown as new \(\) => NSView & \{ followHref: \(\) => void \}\) \{/,
          'class MasonAnchor extends A {',
        )
        .replace(
          /CSSType\('a'\)\(MasonAnchor\);/,
          '',
        )
        .replace(
          /function makeBlockElement\(tag: string\): ElementConstructor \{\s*class MasonBlockElement extends Div \{\}\s*CSSType\(tag\)\(MasonBlockElement\);\s*return MasonBlockElement as unknown as ElementConstructor;\s*\}/,
          (fn) => preserveLines(fn, `function makeBlockElement(tag: string): ElementConstructor {\n  return (masonBlockElements[tag] ?? Div) as unknown as ElementConstructor;\n}`),
        );
      // A class made per tag at run time is one class per listed tag, each its tag's CSS type (`button { … }` rules).
      const tags = /const BLOCK_OVERRIDE_TAGS = \[([^\]]*)\]/.exec(out)?.[1].match(/'[a-z][a-z0-9]*'/g)?.map((t) => t.slice(1, -1)) ?? [];
      if (out.includes('masonBlockElements[tag]')) {
        out +=
          `\n${tags.map((t) => `@CSSType('${t}')\nclass MasonBlockElement_${t} extends Div {}`).join('\n')}\n` +
          `const masonBlockElements: Record<string, ElementConstructor> = { ${tags.map((t) => `${t}: MasonBlockElement_${t} as unknown as ElementConstructor`).join(', ')} };\n`;
      }
    }
    if (norm.endsWith('/mason/input-native.ts')) {
      return `import type { View as NSView } from '@nativescript/core';\nexport interface NativeInputHooks { readonly onEdit: () => void; readonly onReturn: () => void; }\nexport function syncNativeInput(_view: NSView, _tag: string): void {}\nexport function setNativeInputHooks(_view: NSView, _tag: string, _hooks: NativeInputHooks): void {}\nexport function dismissKeyboard(): void {}\nexport function installTapToDismissKeyboard(_view: NSView): () => void { return () => {}; }\n`;
    }
  }
  if (/\bclass\b/.test(out)) {
    out = transformEffectClasses(out, fileName);
  }
  return out;
}

/** Rewrites `this` and value references to `className` inside a static initializer/method to `selfName`. */
function rewriteStaticSelf(exprText: string, className: string, selfName: string, rewriteThis: boolean): string {
  const sf = ts.createSourceFile('__expr.ts', `const __e = (${exprText});`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const offset = 'const __e = ('.length;
  const edits: TextEdit[] = [];
  const isTypePosition = (n: ts.Node): boolean => {
    for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
      if (ts.isTypeNode(p) || ts.isTypeParameterDeclaration(p)) return true;
      if (ts.isExpressionWithTypeArguments(p) && p.expression === n) return false;
    }
    return false;
  };
  const isPropertyName = (id: ts.Identifier): boolean => {
    const p = id.parent;
    if (!p) return false;
    if (ts.isPropertyAccessExpression(p) && p.name === id) return true;
    if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) && p.name === id) return true;
    if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isBindingElement(p)) && p.name === id) return true;
    return false;
  };
  const visit = (n: ts.Node, nestedFn: boolean): void => {
    if (rewriteThis && !nestedFn && n.kind === ts.SyntaxKind.ThisKeyword) {
      edits.push({ start: n.getStart(sf) - offset, end: n.getEnd() - offset, text: selfName });
      return;
    }
    if (ts.isIdentifier(n) && n.text === className && !isPropertyName(n) && !isTypePosition(n)) {
      if (ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n) {
        edits.push({ start: n.getStart(sf) - offset, end: n.getEnd() - offset, text: `${className}: ${selfName}` });
      } else {
        edits.push({ start: n.getStart(sf) - offset, end: n.getEnd() - offset, text: selfName });
      }
      return;
    }
    const nextNested = nestedFn || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isClassLike(n) || ts.isMethodDeclaration(n);
    ts.forEachChild(n, (c) => visit(c, nextNested));
  };
  visit(sf, false);
  return applyEdits(exprText, edits);
}

/** Recognizes `Context.Service<...>()(...)`, `Command.Service<...>()(...)`, `Query.Service<...>()(...)`. */
function isEffectServiceBase(expr: ts.Expression): boolean {
  if (!ts.isCallExpression(expr)) return false;
  const inner = expr.expression;
  if (!ts.isCallExpression(inner)) return false;
  const callee = inner.expression;
  if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'Service' && ts.isIdentifier(callee.expression)) {
    return ['Context', 'Command', 'Query'].includes(callee.expression.text);
  }
  return false;
}

/** Recognizes `(Data.)?TaggedError("Tag")` or `(Data.)?TaggedClass("Tag")` in a class `extends` clause. */
function matchTaggedBase(heritage: ts.ExpressionWithTypeArguments, _sf: ts.SourceFile): { kind: 'error' | 'class'; prefix: string; tag: string; fieldsNode: ts.TypeNode | undefined } | null {
  const expr = heritage.expression;
  if (!ts.isCallExpression(expr) || expr.arguments.length !== 1 || !ts.isStringLiteralLike(expr.arguments[0])) return null;
  const tag = expr.arguments[0].text;
  const callee = expr.expression;
  let prefix = '';
  let fnName = '';
  if (ts.isIdentifier(callee)) {
    fnName = callee.text;
  } else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
    prefix = `${callee.expression.text}.`;
    fnName = callee.name.text;
  }
  if (fnName !== 'TaggedError' && fnName !== 'TaggedClass') return null;
  const fieldsNode = heritage.typeArguments?.[0];
  return { kind: fnName === 'TaggedError' ? 'error' : 'class', prefix, tag, fieldsNode };
}

function extractLiteralFields(typeNode: ts.TypeNode | undefined, sf: ts.SourceFile): Array<{ name: string; optional: boolean; typeText: string }> {
  if (!typeNode || !ts.isTypeLiteralNode(typeNode)) return [];
  const out: Array<{ name: string; optional: boolean; typeText: string }> = [];
  for (const m of typeNode.members) {
    if (!ts.isPropertySignature(m) || !(ts.isIdentifier(m.name) || ts.isStringLiteral(m.name))) continue;
    const name = m.name.text;
    if (name === '_tag') continue;
    out.push({ name, optional: !!m.questionToken, typeText: m.type ? m.type.getText(sf) : 'any' });
  }
  return out;
}

function transformEffectClasses(code: string, fileName: string): string {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits: TextEdit[] = [];
  const extraImports: string[] = [];
  const importedFrom = (symbolName: string): string => {
    for (const s of sf.statements) {
      if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
      const bindings = s.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          if (el.name.text === symbolName) return s.moduleSpecifier.text;
        }
      }
    }
    return 'effect/Data';
  };
  const addedImports = new Set<string>();
  const ensureBaseImport = (kind: 'error' | 'class'): string => {
    const alias = kind === 'error' ? '__EffectDataError' : '__EffectDataClass';
    const exportName = kind === 'error' ? 'Error' : 'Class';
    const fromSpec = importedFrom(kind === 'error' ? 'TaggedError' : 'TaggedClass');
    const key = `${exportName}:${fromSpec}`;
    if (!addedImports.has(key)) {
      addedImports.add(key);
      extraImports.push(`import { ${exportName} as ${alias} } from ${JSON.stringify(fromSpec)};`);
    }
    return alias;
  };

  const interfacesInFile = new Set<string>();
  for (const st of sf.statements) {
    if (ts.isInterfaceDeclaration(st)) interfacesInFile.add(st.name.text);
  }

  for (const st of sf.statements) {
    // 0. `export const Foo: new(...) => Foo = class [extends Base] { ... }` paired with `export interface Foo` -> `export class Foo [extends Base] { ... }`
    if (ts.isVariableStatement(st) && st.declarationList.declarations.length === 1) {
      const decl = st.declarationList.declarations[0];
      if (ts.isIdentifier(decl.name) && interfacesInFile.has(decl.name.text) && decl.type && ts.isConstructorTypeNode(decl.type) && decl.initializer) {
        let initExpr: ts.Expression = decl.initializer;
        while (ts.isAsExpression(initExpr) || ts.isParenthesizedExpression(initExpr)) initExpr = initExpr.expression;
        if (ts.isClassExpression(initExpr)) {
          const exported = !!ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
          const expPrefix = exported ? 'export ' : '';
          const clsName = decl.name.text;
          const orig = code.slice(st.getStart(sf), st.getEnd());
          const ext = initExpr.heritageClauses?.map((h) => h.getText(sf)).join(' ');
          const bodyStart = code.indexOf('{', initExpr.getStart(sf));
          const bodyText = code.slice(bodyStart, initExpr.getEnd());
          const rep = `${expPrefix}class ${clsName}${ext ? ` ${ext}` : ''} ${bodyText}`;
          edits.push({ start: st.getStart(sf), end: st.getEnd(), text: preserveLines(orig, rep) });
          continue;
        }
      }
    }
    if (!ts.isClassDeclaration(st) || !st.name) continue;
    const ext = st.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    if (!ext) continue;
    const className = st.name.text;
    const exported = !!ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const expPrefix = exported ? 'export ' : '';
    const orig = code.slice(st.getStart(sf), st.getEnd());

    // 1. Service classes (`Context.Service` / `Command.Service` / `Query.Service`)
    if (isEffectServiceBase(ext.expression)) {
      const hasInstance = st.members.some((m) => ts.isConstructorDeclaration(m) || !ts.canHaveModifiers(m) || !ts.getModifiers(m)?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword));
      if (hasInstance) continue;
      const baseExprText = ext.expression.getText(sf);
      if (st.members.length === 0) {
        const rep = `${expPrefix}interface ${className} { readonly __nsEffectServiceBrand?: ${JSON.stringify(className)} }\n${expPrefix}const ${className} = ${baseExprText};`;
        edits.push({ start: st.getStart(sf), end: st.getEnd(), text: preserveLines(orig, rep) });
        continue;
      }
      const methodEntries: string[] = [];
      const fieldInits: string[] = [];
      const fieldEntries: string[] = [];
      let fieldIdx = 0;
      for (const m of st.members) {
        if (ts.isMethodDeclaration(m) && m.name) {
          const nameText = m.name.getText(sf);
          const params = m.parameters.map((p) => p.getText(sf)).join(', ');
          const tparams = m.typeParameters ? `<${m.typeParameters.map((tp) => tp.getText(sf)).join(', ')}>` : '';
          const ret = m.type ? `: ${m.type.getText(sf)}` : '';
          const body = m.body ? rewriteStaticSelf(m.body.getText(sf), className, '__self', false) : '{}';
          methodEntries.push(`${nameText}${tparams}(${params})${ret} ${body}`);
        } else if (ts.isGetAccessorDeclaration(m) && m.name) {
          const nameText = m.name.getText(sf);
          const ret = m.type ? `: ${m.type.getText(sf)}` : '';
          const body = m.body ? rewriteStaticSelf(m.body.getText(sf), className, '__self', false) : '{}';
          methodEntries.push(`get ${nameText}()${ret} ${body}`);
        } else if (ts.isPropertyDeclaration(m) && m.name) {
          const nameText = m.name.getText(sf);
          const varName = `__f${fieldIdx++}`;
          const typeAnn = m.type ? `: ${m.type.getText(sf)}` : '';
          const initText = m.initializer ? rewriteStaticSelf(m.initializer.getText(sf), className, '__self', true) : 'undefined';
          fieldInits.push(`const ${varName}${typeAnn} = ${initText};`);
          fieldEntries.push(`${nameText}: ${varName}`);
        }
      }
      const parts: string[] = [
        `${expPrefix}interface ${className} { readonly __nsEffectServiceBrand?: ${JSON.stringify(className)} }`,
        `${expPrefix}const ${className} = (() => {`,
        `  const __base = ${baseExprText};`,
        methodEntries.length ? `  const __self = Object.assign(__base, { ${methodEntries.join(', ')} });` : `  const __self = __base;`,
        ...fieldInits.map((l) => `  ${l}`),
        fieldEntries.length ? `  return Object.assign(__self, { ${fieldEntries.join(', ')} });` : `  return __self;`,
        `})();`,
      ];
      edits.push({ start: st.getStart(sf), end: st.getEnd(), text: preserveLines(orig, parts.join('\n')) });
      continue;
    }

    // 2. TaggedError / TaggedClass subclasses
    const tagged = matchTaggedBase(ext, sf);
    if (tagged) {
      const baseCtor = tagged.prefix ? `${tagged.prefix}${tagged.kind === 'error' ? 'Error' : 'Class'}` : ensureBaseImport(tagged.kind);
      const fields = extractLiteralFields(tagged.fieldsNode, sf);
      const hasCtor = st.members.some(ts.isConstructorDeclaration);
      const existingFields = new Set(
        st.members
          .filter((m): m is ts.PropertyDeclaration => ts.isPropertyDeclaration(m) && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name)))
          .map((m) => (ts.isIdentifier(m.name) ? m.name.text : m.name.getText(sf).slice(1, -1))),
      );
      const declLines: string[] = [`  readonly _tag = ${JSON.stringify(tagged.tag)} as const;`];
      if (tagged.kind === 'error') declLines.push(`  override name = ${JSON.stringify(tagged.tag)};`);
      for (const f of fields) {
        if (existingFields.has(f.name)) continue;
        declLines.push(`  readonly ${f.name}${f.optional ? '?' : '!'}: ${f.typeText};`);
      }
      if (!hasCtor && fields.length > 0) {
        const argType = tagged.fieldsNode!.getText(sf);
        const assigns = fields.map((f) => `    (this as any).${f.name} = (args as any).${f.name};`).join('\n');
        declLines.push(`  constructor(args: ${argType}) {\n    super(args as any);\n    if (args) {\n${assigns}\n    }\n  }`);
      } else if (!hasCtor) {
        declLines.push(`  constructor(args?: any) { super(args); }`);
      }
      const bodyStart = code.indexOf('{', ext.getEnd());
      const bodyInner = code.slice(bodyStart + 1, st.getEnd() - 1);
      const typeArgs = tagged.fieldsNode ? `<${tagged.fieldsNode.getText(sf)}>` : '';
      const rep = `${expPrefix}class ${className} extends ${baseCtor}${typeArgs} {\n${declLines.join('\n')}\n${bodyInner}}`;
      edits.push({ start: st.getStart(sf), end: st.getEnd(), text: preserveLines(orig, rep) });
    }
  }

  const result = applyEdits(code, edits);
  return extraImports.length ? `${extraImports.join('\n')}\n${result}` : result;
}

/** Targeted static lowerings for `effect/src/` modules so unmodified `effect@4.x` compiles natively. */
function transformEffectLib(code: string, norm: string): string {
  if (norm.endsWith('/effect/src/Pipeable.ts')) {
    return code.replace(
      /export const Class: new\(\) => Pipeable = \(function\(\) \{\s*function PipeableBase\(\) \{\}\s*PipeableBase\.prototype = Prototype\s*return PipeableBase as any\s*\}\)\(\)/,
      `export class Class implements Pipeable {\n  pipe(...args: ReadonlyArray<any>): any {\n    return pipeArguments(this, args as any)\n  }\n}`,
    );
  }

  if (norm.endsWith('/effect/src/Data.ts')) {
    let out = code.replace(
      /export const Class: new<A extends Record<string, any> = \{\}>\(\s*args: Types\.VoidIfEmpty<\{ readonly \[P in keyof A\]: A\[P\] \}>\s*\) => Readonly<A> & Pipeable\.Pipeable = class extends Pipeable\.Class \{\s*constructor\(props: object \| undefined\) \{\s*super\(\)\s*if \(props\) \{\s*InternalRecord\.assignProperties\(this, props\)\s*\}\s*\}\s*\} as any/,
      `export class Class<A extends Record<string, any> = {}> extends Pipeable.Class {\n  constructor(args?: Types.VoidIfEmpty<{ readonly [P in keyof A]: A[P] }>) {\n    super()\n    if (args) {\n      InternalRecord.assignProperties(this, args as any)\n    }\n  }\n}`,
    );
    out = out.replace(
      /export const TaggedClass = <Tag extends string>\(\s*tag: Tag\s*\): new<A extends Record<string, any> = \{\}>\(\s*args: Types\.VoidIfEmpty<\{ readonly \[P in keyof A as P extends "_tag" \? never : P\]: A\[P\] \}>\s*\) => Readonly<A> & \{ readonly _tag: Tag \} & Pipeable\.Pipeable =>\s*class extends Class \{\s*readonly _tag = tag\s*\} as any/,
      `export const TaggedClass = <Tag extends string>(tag: Tag): new<A extends Record<string, any> = {}>(args: Types.VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P] }>) => Readonly<A> & { readonly _tag: Tag } & Pipeable.Pipeable => Class as any`,
    );
    out = out.replace(
      /export const Error: new<A extends Record<string, any> = \{\}>\(\s*args: Types\.VoidIfEmpty<\{ readonly \[P in keyof A\]: A\[P\] \}>\s*\) => Cause\.YieldableError & Readonly<A> = core\.Error/,
      `export { Error } from "./internal/core.ts"`,
    );
    return out;
  }

  if (norm.endsWith('/effect/src/internal/core.ts')) {
    let out = code;
    out = out.replace(
      /export const YieldableError: new\(\s*message\?: string,\s*options\?: ErrorOptions\s*\) => Cause\.YieldableError = \(function\(\) \{\s*class YieldableError extends globalThis\.Error \{\}\s*const proto = makePrimitiveProto\(\{\s*op: "YieldableError",\s*\[evaluate\]\(\) \{\s*return exitFail\(this\)\s*\}\s*\}\)\s*delete \(proto as any\)\.toString\s*Object\.assign\(\s*YieldableError\.prototype,\s*proto\s*\)\s*return YieldableError as any\s*\}\)\(\)/,
      `export class YieldableError extends globalThis.Error {\n  constructor(message?: string, options?: ErrorOptions) { super(message, options) }\n  pipe(...args: ReadonlyArray<any>): any { return pipeArguments(this, args as any) }\n  [Symbol.iterator](): any { return new SingleShotGen(this) }\n}\nconst __yeProto = makePrimitiveProto({ op: "YieldableError", [evaluate]() { return exitFail(this) } })\ndelete (__yeProto as any).toString\nObject.assign(YieldableError.prototype, __yeProto)`,
    );
    out = out.replace(
      /export const Error: new<A extends Record<string, any> = \{\}>\(\s*args: Types\.VoidIfEmpty<\{ readonly \[P in keyof A\]: A\[P\] \}>\s*\) => Cause\.YieldableError & Readonly<A> = \(function\(\) \{\s*const plainArgsSymbol = Symbol\.for\("effect\/Data\/Error\/plainArgs"\)\s*return class Base extends YieldableError \{\s*constructor\(args: Record<string, any> \| undefined\) \{\s*super\(args\?\.message, args\?\.cause \? \{ cause: args\.cause \} : undefined\)\s*if \(args\) \{\s*InternalRecord\.assignProperties\(this, args\)\s*\/\/ @effect-diagnostics-next-line floatingEffect:off\s*Object\.defineProperty\(this, plainArgsSymbol, \{\s*value: args,\s*enumerable: false\s*\}\)\s*\}\s*\}\s*override toJSON\(\) \{\s*return \{ \.\.\.\(this as any\)\[plainArgsSymbol\], \.\.\.this \}\s*\}\s*\} as any\s*\}\)\(\)/,
      `const __plainArgsSymbol = Symbol.for("effect/Data/Error/plainArgs")\nexport class Error<A extends Record<string, any> = {}> extends YieldableError {\n  constructor(args?: Types.VoidIfEmpty<{ readonly [P in keyof A]: A[P] }>) {\n    const a = args as Record<string, any> | undefined\n    super(a?.message, a?.cause ? { cause: a.cause } : undefined)\n    if (a) {\n      InternalRecord.assignProperties(this, a)\n      Object.defineProperty(this, __plainArgsSymbol, { value: a, enumerable: false })\n    }\n  }\n  toJSON(): any {\n    return { ...(this as any)[__plainArgsSymbol], ...this }\n  }\n}`,
    );
    out = out.replace(
      /export const TaggedError = <Tag extends string>\(\s*tag: Tag\s*\): new<A extends Record<string, any> = \{\}>\(\s*args: Types\.VoidIfEmpty<\{ readonly \[P in keyof A as P extends "_tag" \? never : P\]: A\[P\] \}>\s*\) => Cause\.YieldableError & \{ readonly _tag: Tag \} & Readonly<A> => \{\s*class Base extends Error<\{\}> \{\s*readonly _tag = tag\s*\}\s*;\(Base\.prototype as any\)\.name = tag\s*return Base as any\s*\}/,
      `export const TaggedError = <Tag extends string>(tag: Tag): new<A extends Record<string, any> = {}>(args: Types.VoidIfEmpty<{ readonly [P in keyof A as P extends "_tag" ? never : P]: A[P] }>) => Cause.YieldableError & { readonly _tag: Tag } & Readonly<A> => Error as any`,
    );
    out = out.replace(
      /const self = Object\.assign\(Object\.create\(Object\.getPrototypeOf\(this\)\), this\)\s*self\.annotations = newAnnotations/,
      `const self: any = this._tag === "Fail" ? new Fail((this as any).error, newAnnotations) : this._tag === "Die" ? new Die((this as any).defect, newAnnotations) : Object.assign(Object.create(Object.getPrototypeOf(this)), this)\n    self.annotations = newAnnotations`,
    );
    return out;
  }

  if (norm.endsWith('/effect/src/Function.ts')) {
    let out = code;
    out = out.replace(
      /<DataLast extends \(\.\.\.args: Array<any>\) => any, DataFirst extends \(\.\.\.args: Array<any>\) => any>\(/g,
      '<DataLast = any, DataFirst = any>(',
    );
    out = out.replace(
      /arity: Parameters<DataFirst>\["length"\], body: DataFirst/g,
      'arity: any, body: DataFirst',
    );
    out = out.replace(
      /isDataFirst: \(args: IArguments\) => boolean, body: DataFirst/g,
      'isDataFirst: (args: any) => boolean, body: DataFirst',
    );
    out = out.replace(
      /if \(typeof arity === "function"\) \{\s*return function\(this: any\) \{\s*return arity\(arguments\)\s*\? body\.apply\(this, arguments as any\)\s*: \(\(self: any\) => body\(self, \.\.\.arguments\)\) as any\s*\}\s*\}/,
      `if (typeof arity === "function") {\n    return function(this: any, ...__args: Array<any>) {\n      return arity(__args as any)\n        ? body.apply(this, __args as any)\n        : ((self: any) => body(self, ...__args)) as any\n    }\n  }`,
    );
    out = out.replace(
      /default:\s*return function\(\) \{\s*if \(arguments\.length >= arity\) \{\s*\/\/ @ts-expect-error\s*return body\.apply\(this, arguments\)\s*\}\s*const args = arguments\s*return function\(self: any\) \{\s*return body\(self, \.\.\.args\)\s*\}\s*\}/,
      `default:\n      return function(this: any, ...args: Array<any>) {\n        if (args.length >= arity) {\n          return body.apply(this, args as any)\n        }\n        return function(self: any) {\n          return body(self, ...args)\n        }\n      }`,
    );
    return out;
  }

  if (norm.endsWith('/effect/src/Formatter.ts')) {
    return code
      .replace(/return Reflect\.ownKeys\(o\)/g, 'return [...Object.getOwnPropertyNames(o), ...Object.getOwnPropertySymbols(o)]')
      .replace(/v\["toString"\] !== Array\.prototype\.toString/g, 'v["toString"] !== ([] as any).toString')
      .replace(/const value = Reflect\.get\(object, key\)/g, 'const value = (object as any)[key]')
      .replace(
        /function isJsonPrimitiveWrapper\(object: object\): boolean \{[\s\S]*?return false\s*\}/,
        'function isJsonPrimitiveWrapper(_object: object): boolean { return false }',
      )
      .replace(
        'function recur(v: unknown, d = 0): string {',
        'let recur: (v: unknown, d?: number) => string\n  recur = (v: unknown, d = 0): string => {',
      )
      .replace(
        'function recurUnsafe(v: unknown, d = 0): string {',
        'const recurUnsafe = (v: unknown, d = 0): string => {',
      );
  }

  if (norm.endsWith('/effect/src/internal/stream.ts')) {
    return code
      .replace(
        /const Stream: \{[\s\S]*?this\.channel = channel\s*\} as any\s*Stream\.prototype = \{\s*\[TypeId\]: streamVariance,\s*pipe\(\) \{\s*return pipeArguments\(this, arguments\)\s*\}\s*\}/,
        `class StreamImpl {\n  readonly [TypeId] = streamVariance\n  channel: any\n  constructor(channel: any) {\n    this.channel = channel\n  }\n  pipe(...args: ReadonlyArray<any>): any {\n    return pipeArguments(this, args as any)\n  }\n}`,
      )
      .replace(/=> new Stream\(channel\)/, '=> new StreamImpl(channel) as any');
  }

  if (norm.endsWith('/effect/src/internal/effect.ts')) {
    return code.replace(/u\.toString !== Array\.prototype\.toString/g, 'u.toString !== ([] as any).toString');
  }

  if (norm.endsWith('/effect/src/SchemaAST.ts')) {
    const cloneHelper = `function __nsCloneAST<A extends AST>(ast: A, changes: any): A {
  const a: any = ast
  const ann = "annotations" in changes ? changes.annotations : a.annotations
  const chk = "checks" in changes ? changes.checks : a.checks
  const enc = "encoding" in changes ? changes.encoding : a.encoding
  const ctx = "context" in changes ? changes.context : a.context
  let out: any
  switch (a._tag) {
    case "Declaration": out = new Declaration("typeParameters" in changes ? changes.typeParameters : a.typeParameters, "run" in changes ? changes.run : a.run, ann, chk, enc, ctx, "encodingChecks" in changes ? changes.encodingChecks : a.encodingChecks, "encodingRun" in changes ? changes.encodingRun : a.encodingRun); break
    case "Null": out = new Null(ann, chk, enc, ctx); break
    case "Undefined": out = new Undefined(ann, chk, enc, ctx); break
    case "Void": out = new Void(ann, chk, enc, ctx); break
    case "Never": out = new Never(ann, chk, enc, ctx); break
    case "Any": out = new Any(ann, chk, enc, ctx); break
    case "Unknown": out = new Unknown(ann, chk, enc, ctx); break
    case "ObjectKeyword": out = new ObjectKeyword(ann, chk, enc, ctx); break
    case "Enum": out = new Enum("enums" in changes ? changes.enums : a.enums, ann, chk, enc, ctx); break
    case "TemplateLiteral": out = new TemplateLiteral("parts" in changes ? changes.parts : a.parts, ann, chk, enc, ctx); break
    case "UniqueSymbol": out = new UniqueSymbol("symbol" in changes ? changes.symbol : a.symbol, ann, chk, enc, ctx); break
    case "Literal": out = new Literal("literal" in changes ? changes.literal : a.literal, ann, chk, enc, ctx); break
    case "String": out = new String(ann, chk, enc, ctx); break
    case "Number": out = new Number(ann, chk, enc, ctx); break
    case "Boolean": out = new Boolean(ann, chk, enc, ctx); break
    case "Symbol": out = new Symbol(ann, chk, enc, ctx); break
    case "BigInt": out = new BigInt(ann, chk, enc, ctx); break
    case "Arrays": out = new Arrays("isMutable" in changes ? changes.isMutable : a.isMutable, "elements" in changes ? changes.elements : a.elements, "rest" in changes ? changes.rest : a.rest, ann, chk, enc, ctx, "encodingChecks" in changes ? changes.encodingChecks : a.encodingChecks); break
    case "Objects": out = new Objects("propertySignatures" in changes ? changes.propertySignatures : a.propertySignatures, "indexSignatures" in changes ? changes.indexSignatures : a.indexSignatures, ann, chk, enc, ctx, "encodingChecks" in changes ? changes.encodingChecks : a.encodingChecks); break
    case "Suspend": out = new Suspend("thunk" in changes ? changes.thunk : a.thunk, ann, chk, enc, ctx); break
    case "Union": out = new Union("types" in changes ? changes.types : a.types, "options" in changes ? changes.options : a.options, ann, chk, enc, ctx, "encodingChecks" in changes ? changes.encodingChecks : a.encodingChecks); break
    default: out = Object.assign(Object.create(Object.getPrototypeOf(ast)), ast, changes); break
  }
  return out as A
}
function copy<A extends AST>(ast: A, changes: Partial<AST>): A {`;
    return code
      .replace(
        /const objectPrototypeKeys = new Set<PropertyKey>\(Reflect\.ownKeys\(Object\.prototype\)\)\.add\("__proto__"\)/,
        'const objectPrototypeKeys = new Set<PropertyKey>(["constructor","__defineGetter__","__defineSetter__","hasOwnProperty","__lookupGetter__","__lookupSetter__","isPrototypeOf","propertyIsEnumerable","toString","valueOf","__proto__","toLocaleString"])',
      )
      .replace(
        /Reflect\.ownKeys\(changes\)/g,
        '[...Object.getOwnPropertyNames(changes), ...Object.getOwnPropertySymbols(changes)]',
      )
      .replace('function copy<A extends AST>(ast: A, changes: Partial<AST>): A {', cloneHelper)
      .replace(
        'const out = Object.assign(Object.create(Object.getPrototypeOf(ast)), ast, changes) as A',
        'const out = __nsCloneAST(ast, changes)',
      )
      .replace(
        'const owner = Object.assign(Object.create(Object.getPrototypeOf(ast)), ast, { encoding: undefined }) as A',
        'const owner = __nsCloneAST(ast, { encoding: undefined })',
      );
  }

  if (norm.endsWith('/effect/src/Schema.ts')) {
    return code.replace(
      /constructor\(issue: SchemaIssue\.Issue\) \{\s*const stackTraceLimit = getStackTraceLimit\(\)\s*setStackTraceLimit\(0\)\s*try \{\s*super\(\{ issue \}\)\s*\} finally \{\s*setStackTraceLimit\(stackTraceLimit\)\s*\}\s*\}/,
      `constructor(issue: SchemaIssue.Issue) {\n    super({ issue })\n  }`,
    );
  }

  if (norm.endsWith('/effect/src/internal/schema/make.ts')) {
    return code.replace(
      /export function make<S extends Schema\.Constraint>\(ast: S\["ast"\], options\?: object\): S \{[\s\S]*?\n\}/,
      `export function make<S extends Schema.Constraint>(ast: S["ast"], options?: object): S {
  function Schema() {}
  const self: any = Object.setPrototypeOf(Schema, SchemaProto)
  self[TypeId] = TypeId
  let __make: any = undefined
  let __makeEffect: any = undefined
  let __makeOption: any = undefined
  self.make = (input: any, opts?: any) => (__make ?? (__make = SchemaParser.make(self)))(input, opts)
  self.makeEffect = (input: any, opts?: any) => (__makeEffect ?? (__makeEffect = SchemaParser.makeEffect(self)))(input, opts)
  self.makeOption = (input: any, opts?: any) => (__makeOption ?? (__makeOption = SchemaParser.makeOption(self)))(input, opts)
  self.pipe = (...args: Array<any>) => Pipeable.pipeArguments(self, args)
  self.annotate = (annotations: Schema.Annotations.Annotations) => self.rebuild(SchemaAST.annotate(self.ast, annotations))
  self.annotateKey = (annotations: Schema.Annotations.Key<unknown>) => self.rebuild(SchemaAST.annotateKey(self.ast, annotations))
  self.check = (...checks: readonly [SchemaAST.Check<unknown>, ...Array<SchemaAST.Check<unknown>>]) => self.rebuild(SchemaAST.appendChecks(self.ast, checks))
  self.rebuild = (nextAst: SchemaAST.AST) => make(nextAst, self[RebuildOptions])
  if (
    options &&
    (Object.hasOwn(options, "name") || Object.hasOwn(options, "length") || Object.hasOwn(options, "__proto__"))
  ) {
    for (const __k of [...Object.getOwnPropertyNames(options), ...Object.getOwnPropertySymbols(options)]) {
      const __d = Object.getOwnPropertyDescriptor(options, __k)
      if (__d) Object.defineProperty(self, __k, __d)
    }
  } else {
    Object.assign(self, options)
  }
  self[RebuildOptions] = options
  self.ast = ast
  return self
}`,
    );
  }

  return code;
}

/** Targeted static lowerings for `@effect/ui/src/` modules so unmodified `@effect/ui` compiles natively. */
function transformEffectUiLib(code: string, norm: string): string {
  if (norm.endsWith('/@effect/ui/src/html/Html.ts')) {
    return code.replace(/Record<string,\s*VoidElement<any,\s*any,\s*any,\s*any>>/g, 'Record<string, any>');
  }

  if (norm.endsWith('/@effect/ui/src/UiStruct.ts')) {
    return code.replace(
      /Reflect\.ownKeys\(fields\)/g,
      '[...Object.getOwnPropertyNames(fields), ...Object.getOwnPropertySymbols(fields)]',
    );
  }

  if (norm.endsWith('/@effect/ui/src/View.ts')) {
    return code
      .replace(
        /if \(this\.attr !== ElementBuilder\.prototype\.attr\)/,
        'if (false)',
      )
      .replace(
        /let Class = elements === lastElements[\s\S]*?return new Class\(props, elements, running, path \?\? "", store\) as any/,
        `const __helper = new HelperImpl(props, elements, running, path ?? "", store) as any\n  Object.assign(__helper, (elements as any).tags)\n  return __helper`,
      )
      .replace(
        /const copyBuilder = <B extends ElementBuilder<any, any, any, any>>\([\s\S]*?return Object\.assign\(Object\.create\(Object\.getPrototypeOf\(builder\)\), builder\)\n\}/,
        `const copyBuilder = <B extends ElementBuilder<any, any, any, any>>(\n  builder: B\n): B => {\n  const __cloned = builder instanceof NoTextBuilder ? new NoTextBuilder(builder.tag, (builder as any).vocabulary) : new (builder.constructor as any)(builder.tag)\n  return Object.assign(__cloned, builder)\n}`,
      )
      .replace(
        /const blank: ElementBuilder<any, any, any, any> = Object\.assign\(\s*Object\.create\(Object\.getPrototypeOf\(builder\)\),\s*blankFields,\s*\{ tag: builder\.tag, removals: \[\] \}\s*\)/,
        `const blank: ElementBuilder<any, any, any, any> = Object.assign(\n    builder instanceof NoTextBuilder ? new NoTextBuilder(builder.tag, (builder as any).vocabulary) : new (builder.constructor as any)(builder.tag),\n    blankFields,\n    { tag: builder.tag, removals: [] }\n  )`,
      )
      .replace(
        /const root = \(\.\.\.inputs: ReadonlyArray<Input<any, any>>\) =>\s*\(root as any\)\.children\(\.\.\.inputs\)\s*Object\.setPrototypeOf\(root, Object\.getPrototypeOf\(builder\)\)\s*return Object\.assign\(root, builder\) as any/,
        `const root = (...inputs: ReadonlyArray<Input<any, any>>) =>\n    (builder as any).children(...inputs)\n  Object.setPrototypeOf(root, builder)\n  return Object.assign(root, builder) as any`,
      );
  }

  if (norm.endsWith('/@effect/ui/src/Component.ts')) {
    return code.replace(
      /return StepProto\.send\.call\(\s*this,\s*target === "self" \? this\["~self"\] as unknown as Headless\.Any : target,\s*message\s*\)/,
      `const __owner = target === "self" ? this["~self"] as unknown as Headless.Any : target\n    return stepWith(this, { sends: [...this.sends, { owner: __owner, message }] })`,
    );
  }

  if (norm.endsWith('/@effect/ui/src/internal/runtime.ts')) {
    return code
      .replace('  let dispatching: Kernel.Instance | undefined\n', '')
      .replace('  let outcome: Dispatched | undefined\n', '')
      .replace('  let hydrating: hydrateRun.Session | undefined\n', '')
      .replace('  let kernelRoot: Kernel.Root | undefined\n', '')
      .replace(
        '  const record: Kernel.Recorder = (inst, draft) => {',
        '  let dispatching: Kernel.Instance | undefined\n  let outcome: Dispatched | undefined\n  let hydrating: hydrateRun.Session | undefined\n  let kernelRoot: Kernel.Root | undefined\n  const record: Kernel.Recorder = (inst, draft) => {',
      );
  }

  if (norm.endsWith('/@effect/ui/src/internal/kernel.ts')) {
    return code
      .replace(
        /kids = new Array\(views\.length\)\s*for \(let index = 0; index < views\.length; index\+\+\) \{\s*place\(host, node, kids\[index\] = create\(inst, views\[index\]!\), null\)\s*\}/,
        `kids = []\n        for (let index = 0; index < views.length; index++) {\n          const __k = create(inst, views[index]!)\n          kids.push(__k)\n          place(host, node, __k, null)\n        }`,
      )
      .replace(
        /const kids: Array<Rec> = rec\.kids = new Array\(views\.length\)\s*for \(let index = 0; index < views\.length; index\+\+\) \{\s*kids\[index\] = create\(declarer, views\[index\]!\)\s*\}/,
        `const kids: Array<Rec> = []\n    rec.kids = kids\n    for (let index = 0; index < views.length; index++) {\n      kids.push(create(declarer, views[index]!))\n    }`,
      )
      .replace(
        /const kids: Array<Rec> = new Array\(views\.length\)\s*for \(let index = 0; index < views\.length; index\+\+\) \{\s*place\(host, node, kids\[index\] = create\(inst, views\[index\]!\), null\)\s*\}/,
        `const kids: Array<Rec> = []\n      for (let index = 0; index < views.length; index++) {\n        const __k = create(inst, views[index]!)\n        kids.push(__k)\n        place(host, node, __k, null)\n      }`,
      )
      .replace(
        /let out: Array<Rec> = oldEnd === end \? olds : new Array\(views\.length\)/,
        `let out: Array<Rec> = oldEnd === end ? olds : Array.from({ length: views.length }) as Array<Rec>`,
      )
      .replace(
        /out = new Array\(views\.length\)/,
        `out = Array.from({ length: views.length }) as Array<Rec>`,
      );
  }

  if (norm.endsWith('/@effect/ui/src/Command.ts')) {
    return code
      .replace(
        /export const Service: <Self>\(\) => \{\s*<const Key extends string>\(\s*key: Key,\s*options\?: undefined\s*\):/,
        `export const Service: <Self>() => {\n  <const Key extends string>(\n    key: Key\n  ):`,
      )
      .replace(
        /class CommandService extends Base \{\s*static readonly success = success\s*static readonly error = error\s*static toLayer\(\s*build: \(\(args: any\) => any\) \| Effect\.Effect<\(args: any\) => any, any, any>\s*\): Layer\.Layer<any, any, any> \{\s*return Effect\.isEffect\(build\)\s*\? Layer\.effect\(Base, build\)\s*: Layer\.succeed\(Base, build\)\s*\}\s*\}/,
        `const CommandService: any = Object.assign(Base, {\n    success,\n    error,\n    toLayer(build: ((args: any) => any) | Effect.Effect<(args: any) => any, any, any>): Layer.Layer<any, any, any> {\n      return Effect.isEffect(build) ? Layer.effect(Base, build) : Layer.succeed(Base, build)\n    }\n  })`,
      );
  }

  if (norm.endsWith('/@effect/ui/src/Query.ts')) {
    let out = code;
    // Replace local `class extends QueryService` in `Service`
    out = out.replace(
      /return class extends QueryService \{\s*static set\(args: unknown, value: unknown\) \{\s*return write\(QueryService, args, value\)\s*\}\s*\}/,
      `return Object.assign(QueryService, { set(args: unknown, value: unknown) { return write(QueryService, args, value) } }) as any`,
    );
    // Replace local `class QueryService extends Base` in `queryClass`
    const qsStart = out.indexOf('  class QueryService extends Base {');
    if (qsStart >= 0) {
      const qsEnd = out.indexOf('\n  return QueryService', qsStart);
      if (qsEnd > qsStart) {
        const body = out.slice(qsStart + '  class QueryService extends Base {'.length, qsEnd).replace(/\}\s*$/, '');
        const sf = ts.createSourceFile('__q.ts', `class QueryService {${body}}`, ts.ScriptTarget.Latest, true);
        const cls = sf.statements[0] as ts.ClassDeclaration;
        const propEntries: string[] = [];
        for (const m of cls.members) {
          if (ts.isPropertyDeclaration(m) && m.name) {
            propEntries.push(`${m.name.getText(sf)}: ${m.initializer ? m.initializer.getText(sf) : 'undefined'}`);
          } else if (ts.isMethodDeclaration(m) && m.name) {
            const params = m.parameters.map((p) => p.getText(sf)).join(', ');
            const ret = m.type ? `: ${m.type.getText(sf)}` : '';
            propEntries.push(`${m.name.getText(sf)}(${params})${ret} ${m.body!.getText(sf)}`);
          }
        }
        const replacement = `  const QueryService: any = Object.assign(Base, {\n    ${propEntries.join(',\n    ')}\n  })`;
        out = out.slice(0, qsStart) + replacement + out.slice(qsEnd);
      }
    }
    // Replace materialize + prototype slot helpers + copyWithout with non-Proxy/non-Reflect equivalents
    const matStart = out.indexOf('const materialize = (');
    const copyBytesEnd = out.indexOf('/**\n * A snapshot of the encoding', matStart);
    if (matStart >= 0 && copyBytesEnd > matStart) {
      const simpleMat = `const materialize = (u: unknown, seen = new Map<object, unknown>()): unknown => {
  if (typeof u === "function") return standIn(u)
  if (typeof u !== "object" || u === null) return u
  if (Equal.symbol in u) return standIn(u)
  const known = seen.get(u)
  if (known !== undefined) return known
  if (u instanceof ArrayBuffer) return u.slice(0)
  if (ArrayBuffer.isView(u)) return new Uint8Array(u.buffer, u.byteOffset, u.byteLength).slice()
  if (Array.isArray(u)) {
    const out: Array<unknown> = []
    seen.set(u, out)
    for (let i = 0; i < u.length; i++) out.push(materialize(u[i], seen))
    return out
  }
  if (u instanceof Date) return new Date(u.getTime())
  if (u instanceof RegExp) return new RegExp(u.source, u.flags)
  if (u instanceof Map) {
    const out = new Map()
    seen.set(u, out)
    u.forEach((value, key) => out.set(materialize(key, seen), materialize(value, seen)))
    return out
  }
  if (u instanceof Set) {
    const out = new Set()
    seen.set(u, out)
    u.forEach((value) => out.add(materialize(value, seen)))
    return out
  }
  const out: Record<PropertyKey, unknown> = Object.create(null)
  seen.set(u, out)
  for (const key of [...Object.getOwnPropertyNames(u), ...Object.getOwnPropertySymbols(u)]) {
    if (key === Hash.symbol) continue
    out[key] = materialize((u as any)[key], seen)
  }
  return out
}
const standIns = new WeakMap<object, object>()
const standIn = (u: object): object => {
  let out = standIns.get(u)
  if (out === undefined) {
    out = Equal.byReferenceUnsafe(Object.create(null) as object)
    standIns.set(u, out)
  }
  return out
}
`;
      out = out.slice(0, matStart) + simpleMat + out.slice(copyBytesEnd);
    }
    out = out.replace(
      /const copyWithout = \(o: object, names: ReadonlyArray<PropertyKey>\): object => \{[\s\S]*?return out\s*\}/,
      `const copyWithout = (o: object, names: ReadonlyArray<PropertyKey>): object => {
  const drop = new Set<PropertyKey>(names)
  const out: any = Object.create(Object.getPrototypeOf(o))
  for (const key of [...Object.getOwnPropertyNames(o), ...Object.getOwnPropertySymbols(o)]) {
    if (drop.has(key)) continue
    const d = Object.getOwnPropertyDescriptor(o, key)
    if (d) Object.defineProperty(out, key, d)
  }
  if (Object.isFrozen(o)) Object.freeze(out)
  else if (Object.isSealed(o)) Object.seal(out)
  else if (!Object.isExtensible(o)) Object.preventExtensions(out)
  return out
}`,
    );
    return out;
  }

  return code;
}
