// What the translators do for Svelte: its stores, `get(store)`, `tick()`, modals, transitions, and svelte-native navigation.
import { core, ts } from './core-api.ts';
import type { FrameworkModel, KotlinTranslatorView, SwiftTranslatorView, TranslatorHooks, TranslatorView } from '@nstudio/nativescript-compiler/adapter-api';

const model: FrameworkModel = {
  signalTypes: { Writable: 'store', Readable: 'store' },
  signalConstructors: { writable: 'always-changed', readable: 'always-changed' },
  typeMap: { NativeViewElementNode: { type: 'Any?', shim: true }, OutputEmitterRef: 'Emitter<$0>' },
  pure: ['writable', 'readable'],
  throwsModel: { rethrowing: ['Writable.update'] },
};

const TRANSITIONS = new Set(['fade', 'fly', 'slide', 'scale']);

function modalCall(t: TranslatorView, e: ts.CallExpression, platform: 'swift' | 'kotlin'): string | undefined {
  const first = e.arguments[0];
  if (!first || !ts.isObjectLiteralExpression(first)) return undefined;
  let component = '';
  let pageIdent: ts.Identifier | undefined;
  const given = new Map<string, ts.Expression>();
  const settings: string[] = [];
  for (const p of first.properties) {
    if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) continue;
    const key = p.name.text;
    if (key === 'page' && ts.isIdentifier(p.initializer)) {
      component = p.initializer.text;
      pageIdent = p.initializer;
    } else if (key === 'props' && ts.isObjectLiteralExpression(p.initializer)) {
      for (const q of p.initializer.properties) {
        if (ts.isShorthandPropertyAssignment(q)) given.set(q.name.text, q.name);
        else if (ts.isPropertyAssignment(q) && ts.isIdentifier(q.name)) given.set(q.name.text, q.initializer);
      }
    } else if (key === 'fullscreen' || key === 'animated' || key === 'cancelable') {
      settings.push(platform === 'swift' ? `${key}: ${t.expr(p.initializer)}` : `${key} = ${t.expr(p.initializer)}`);
    }
  }
  const info = component ? t.components.get(component) : undefined;
  if (!info) throw t.error(e, `showModal(${component || '?'}): page must be a component`);
  const pageSym = pageIdent ? t.resolve(pageIdent) : undefined;
  const instanceType = pageSym ? t.checker.getDeclaredTypeOfSymbol(pageSym) : undefined;
  const argValue = (prop: string, empty: string) => {
    const val = given.get(prop);
    if (!val) return empty;
    const sym = instanceType?.getProperty(prop);
    const decl = sym?.valueDeclaration;
    const pt = decl ? t.type(t.checker.getTypeOfSymbolAtLocation(sym, decl), e) : undefined;
    return pt ? t.coerce(val, pt) : t.expr(val);
  };
  const cls = info.className ?? component;
  const ret = t.typeOf(e);
  const inner = /^JSPromise<(.*)>$/.exec(ret)?.[1] ?? 'Any?';
  if (platform === 'swift') {
    const args = info.props.map((p) => `${core.swift.ident(p)}: ${argValue(p, 'nil')}`).join(', ');
    const cast = inner === 'Any?' || inner === 'Any' ? 'value' : inner === 'Bool' ? 'jsTruthy(value)' : inner === 'Double' ? 'jsToNumber(value)' : inner === 'String' ? 'jsToString(value)' : inner.endsWith('?') ? `(value as? ${inner.slice(0, -1)})` : `(value as! ${inner})`;
    settings.push(`closeCallback: { value in resolvers.resolve(${cast}) }`);
    return `JSPromise<${inner}> { resolvers in Modal.show(${settings.join(', ')}) { try ${cls}(${args}).${info.members.render}() } }`;
  }
  const args = info.props.map((p) => `${core.kotlin.ident(p)} = ${argValue(p, 'null')}`).join(', ');
  const cast = inner === 'Any?' || inner === 'Any' ? 'value' : inner === 'Boolean' ? 'jsTruthy(value)' : inner === 'Double' ? 'jsToNumber(value)' : inner === 'String' ? 'jsToString(value)' : inner.endsWith('?') ? `(value as? ${inner.slice(0, -1)})` : `(value as ${inner})`;
  settings.push(`closeCallback = { value -> resolvers.resolve(${cast}) }`);
  return `JSPromise<${inner}> { resolvers -> Modal.show(${settings.join(', ')}) { ${cls}(${args}).${info.members.render}() } }`;
}

function makeGlobalCall(platform: 'swift' | 'kotlin') {
  return function globalCall(t: TranslatorView, name: string, e: ts.CallExpression, _decl: ts.Declaration | undefined, lib: boolean): string | undefined {
    const first = e.arguments[0];
    if (name === 'get' && e.arguments.length === 1 && (t.symbolName(first) === 'Writable' || t.symbolName(first) === 'Readable')) return `${t.expr(first)}.value`;
    if (name === 'navigate' && first && ts.isObjectLiteralExpression(first)) {
      const page = first.properties.find((p) => p.name && (p.name as ts.Identifier).text === 'page');
      return t.navigate(e, ((page as ts.PropertyAssignment).initializer as ts.Identifier).text, first);
    }
    if (name === 'goBack' && lib) return 'kitNavigateBack()';
    if (name === 'closeModal' && lib) return `Modal.close(${first ? t.coerce(first, 'Any?') : ''})`;
    if (name === 'showModal' && lib) return modalCall(t, e, platform);
    if (name === 'tick' && !e.arguments.length && lib) return 'Reactivity.tick()';
    if (name === 'output' && lib) return `${t.typeOf(e)}()`;
    if (TRANSITIONS.has(name) && lib) {
      return platform === 'swift' ? '{ (_: Any?) -> () -> Void in { () -> Void in } }' : '{ _: Any? -> {} }';
    }
    return undefined;
  };
}

/** `emit(value)` of an event's emitter (from `createEventDispatcher` or forwarded `on:` events). */
function methodCall(t: TranslatorView, owner: string, method: string, e: ts.CallExpression): string | undefined {
  if (owner !== 'OutputEmitterRef' || (method !== 'emit' && method !== 'next')) return undefined;
  const target = (e.expression as ts.PropertyAccessExpression).expression;
  const value = /^(?:OutputEmitterRef|EventEmitter|Emitter)<(.*)>[?!]?$/.exec(t.typeOf(target))?.[1];
  const a = e.arguments[0];
  return `${t.expr(target)}.emit(${a ? (value && value !== 'Void' && value !== 'Unit' ? t.coerce(a, value) : t.expr(a)) : ''})`;
}

export const swiftHooks: TranslatorHooks<SwiftTranslatorView> = { ...model, globalCall: makeGlobalCall('swift'), methodCall };
export const kotlinHooks: TranslatorHooks<KotlinTranslatorView> = { ...model, globalCall: makeGlobalCall('kotlin'), methodCall };
