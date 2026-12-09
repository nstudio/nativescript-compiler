import ts from 'typescript';
import { CF_CLASSES, functionParts, metatype, RT } from '../syntax.ts';
import { posted } from './bridging.ts';
import { lookupClass, lookupInit, lookupTypealias, moduleOfDeclaration, nativeTable, type NativeClass, type NativeMethod, type NativeProperty, type SwiftType } from './sdk.ts';
import { compareText } from '../../program/order.ts';
import { newerVersion } from '../../semantics/lang.ts';

/**
 * Native objects script holds untyped (`declare var NSCSurface: any`,
 * `this._surface.createContext(…)`): NativeScript's runtime finds the
 * member by name in its metadata when the call runs. A compiled app has the
 * same metadata at build time: for each member name script uses on an untyped
 * value, the Swift that calls that member on each plugin class having it,
 * chosen by the object's class when the call runs. A name no class has is
 * left to the runtime's dynamic lookup.
 */

/** How script uses a member name on untyped values. */
export interface UntypedUse {
	get: boolean;
	set: boolean;
	arities: Set<number>;
}

/** The member names script reads, writes and calls on `any` values in these files. */
export function untypedMembers(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): Map<string, UntypedUse> {
	const uses = new Map<string, UntypedUse>();
	const use = (name: string) => uses.get(name) ?? uses.set(name, { get: false, set: false, arities: new Set() }).get(name)!;
	const untyped = (e: ts.Expression) => !!(checker.getTypeAtLocation(e).flags & ts.TypeFlags.Any);
	const visit = (n: ts.Node): void => {
		if (ts.isPropertyAccessExpression(n) && untyped(n.expression)) {
			const u = use(n.name.text);
			const parent = n.parent;
			if (ts.isCallExpression(parent) && parent.expression === n) u.arities.add(parent.arguments.length);
			else if (ts.isBinaryExpression(parent) && parent.left === n && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) u.set = true;
			else u.get = true;
		}
		ts.forEachChild(n, visit);
	};
	for (const f of files) if (!f.isDeclarationFile) visit(f);
	return uses;
}

/**
 * The properties plugin typings declare `readonly` (`readonly xAxis: ChartXAxis`), by `Module.Class.property`: an
 * `@objc` property Swift sets only inside its module (`internal(set)`), which its symbol graph shows settable.
 */
export function typedReadonly(files: readonly ts.SourceFile[], modules: string[]): Set<string> {
	const out = new Set<string>();
	for (const f of files) {
		const module = f.isDeclarationFile ? moduleOfDeclaration(f.fileName) : null;
		if (!module || !modules.includes(module)) continue;
		for (const st of f.statements) {
			if (!ts.isClassDeclaration(st) || !st.name) continue;
			for (const m of st.members) if (ts.isPropertyDeclaration(m) && ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.ReadonlyKeyword)) out.add(`${module}.${st.name.text}.${m.name.getText()}`);
		}
	}
	return out;
}

interface Candidate {
	js: string;
	cls: NativeClass;
	depth: number;
}

/**
 * The Swift source of `__NativeDispatch`, or null when no plugin class has a member script uses untyped. `declared` says
 * whether the app's module or the kit declares a type of a name, which hides a native class of that name.
 */
export function nativeDispatch(modules: string[], uses: Map<string, UntypedUse>, deploymentTarget: string, defined: Record<string, string[]> = {}, declared: (name: string) => boolean = () => false, readonly: ReadonlySet<string> = new Set()): string | null {
	const candidates: Candidate[] = [];
	const missing = new Set<string>();
	for (const module of modules) {
		// A class its headers declare and its binary does not define is no class at run time.
		const built = defined[module] ? new Set(defined[module]) : null;
		for (const [js, cls] of Object.entries(nativeTable(module).classes)) {
			if (cls.kind !== 'class' || cls.extension || cls.module !== module) continue;
			if (built && !built.has(js)) {
				missing.add(cls.swift);
				missing.add(`${module}.${cls.swift}`);
				continue;
			}
			let depth = 0;
			for (let b = cls.base; b; b = lookupClass(module, b)?.base) depth++;
			candidates.push({ js, cls, depth });
		}
	}
	for (const { cls } of candidates) missing.delete(cls.swift);
	// A subclass's member before the one it inherits.
	candidates.sort((a, b) => b.depth - a.depth || compareText(a.js, b.js));
	// A class name two modules declare is written with its module's.
	const named = new Map<string, number>();
	for (const { cls } of candidates) named.set(cls.swift, (named.get(cls.swift) ?? 0) + 1);
	const moduleShadowed = (m: string) => declared(m) || named.has(m);
	const qualified = (cls: NativeClass) => !moduleShadowed(cls.module) && (named.get(cls.swift)! > 1 || !['Foundation', 'UIKit'].includes(cls.module) || declared(cls.swift));
	const typeName = (cls: NativeClass) => (qualified(cls) ? `${cls.module}.${cls.swift}` : cls.swift);
	// The same names inside the members' types (a block's parameter, an argument's class, or a colliding enum).
	const hidden = new Map(candidates.filter(({ cls }) => named.get(cls.swift) === 1 && qualified(cls)).map(({ cls }) => [cls.swift, typeName(cls)]));
	for (const module of modules) {
		for (const e of Object.values(nativeTable(module).enums)) {
			if (e.swift && !hidden.has(e.swift) && declared(e.swift) && !moduleShadowed(module)) hidden.set(e.swift, `${module}.${e.swift}`);
		}
	}
	const typed = (type: SwiftType) => (hidden.size ? type.replace(/(?<![\w.])[A-Z]\w*/g, (n) => hidden.get(n) ?? n) : type);
	const gets: string[] = [],
		sets: string[] = [],
		calls: string[] = [];
	const guarded = (introduced: string | undefined, code: string) => (introduced && newerVersion(introduced, deploymentTarget) ? `if #available(iOS ${introduced}, *) { ${code} }` : code);
	for (const [name, u] of [...uses].sort(([a], [b]) => compareText(a, b))) {
		const get: string[] = [],
			set: string[] = [],
			call: string[] = [];
		for (const { js, cls } of candidates) {
			for (const isStatic of [false, true]) {
				// The class's own members: what it inherits from the SDK's classes the runtime's lookup by name answers.
				const own = isStatic ? cls.static : cls.instance;
				const m = Object.hasOwn(own, name) ? own[name] : null;
				if (!m) continue;
				const self = isStatic ? `let o = object as? ${typeName(cls)}.Type` : `let o = object as? ${typeName(cls)}`;
				if (m.kind === 'property') {
					const p = m as NativeProperty;
					if (u.get) get.push(guarded(p.introduced, `if ${self} { return .some(${fromNative(`o.${p.swift}`, typed(p.type))}) }`));
					const value = !p.readonly && u.set && !readonly.has(`${cls.module}.${js}.${name}`) ? toNative('value', typed(p.type), missing, cls.module, typed) : null;
					if (value) set.push(guarded(p.introduced, `if ${self} { o.${p.swift} = ${value}; return true }`));
					continue;
				}
				if (m.kind !== 'method') continue;
				const method = { ...(m as NativeMethod), params: (m as NativeMethod).params.map(typed), returns: typed((m as NativeMethod).returns) };
				const given = method.params.length - (method.errorParam === undefined ? 0 : 1);
				if (!u.arities.has(given)) continue;
				const appDelegate = method.swift === 'application' && ['applicationOpenURLOptions', 'applicationOpenURLSourceApplicationAnnotation'].includes(name) && !method.params[0]?.endsWith('?');
				// `UIApplicationDelegate.application(_:open:sourceApplication:annotation:)` declares `annotation: Any` (non-optional).
				const argMethod = appDelegate && name === 'applicationOpenURLSourceApplicationAnnotation' && method.params[3] === 'Any?' ? { ...method, params: method.params.map((p, k) => (k === 3 ? 'Any' : p)) } : method;
				const args = argumentList(argMethod, missing, cls.module, typed);
				if (args === null) continue;
				const invoke = appDelegate ? `((o as any UIApplicationDelegate).application?(${args}) ?? false)` : `${method.throws ? 'try ' : ''}o.${method.swift}(${args})`;
				call.push(guarded(method.introduced, `if ${self}, arguments.count == ${given} { ${method.returns === 'Void' ? `${invoke}; return .some(nil)` : `return .some(${fromNative(invoke, method.returns)})`} }`));
			}
			// `Cls.alloc().initWithFrame(rect)`: the class's initializer, on what `alloc` gave.
			// Per Swift automatic initializer inheritance, a subclass declaring its own initializers does not inherit superclass ones unless redeclared.
			if (/^init([A-Z]|$)/.test(name)) {
				const ownInit = Object.hasOwn(cls.inits, name) ? cls.inits[name] : null;
				const init = name === 'init' ? null : ownInit ?? (Object.keys(cls.inits).length === 0 && !cls.swiftInits?.length ? lookupInit(cls.module, js, name) : null);
				const given = init ? init.params.length - (init.errorParam === undefined ? 0 : 1) : 0;
				if (init && u.arities.has(given)) {
					const args = argumentList({ ...init, params: init.params.map(typed) }, missing, cls.module, typed);
					if (args !== null) call.push(guarded(init.introduced, `if let a = object as? JSNativeAllocation, a.cls == ${typeName(cls)}.self { return .some(${init.throws ? 'try ' : ''}${typeName(cls)}(${args})) }`));
				}
			}
		}
		const lit = JSON.stringify(name);
		if (get.length) gets.push(`        case ${lit}:\n${get.map((g) => `            ${g}\n`).join('')}`);
		if (set.length) sets.push(`        case ${lit}:\n${set.map((g) => `            ${g}\n`).join('')}`);
		if (call.length) calls.push(`        case ${lit}:\n${call.map((g) => `            ${g}\n`).join('')}`);
	}
	if (!gets.length && !sets.length && !calls.length) return null;
	const fn = (signature: string, cases: string[], miss: string) => `    static func ${signature} {
        switch key {
${cases.join('')}        default: break
        }
        return ${miss}
    }
`;
	return `enum __NativeDispatch {
    static func install() {
        JSNativeDispatch.get = { o, k in get(o, k) }
        JSNativeDispatch.set = { o, k, v in set(o, k, v) }
        JSNativeDispatch.call = { o, k, a in try call(o, k, a) }
    }

${fn('get(_ object: AnyObject, _ key: String) -> Any??', gets, 'nil')}
${fn('set(_ object: AnyObject, _ key: String, _ value: Any?) -> Bool', sets, 'false')}
${fn('call(_ object: AnyObject, _ key: String, _ arguments: [Any?]) throws -> Any??', calls, 'nil')}}
`;
}

/** A method's arguments from the call's, or null when one of its parameters takes nothing script can give (a block). */
function argumentList(m: NativeMethod, missing: ReadonlySet<string>, module: string, typed: (t: SwiftType) => SwiftType): string | null {
	const out: string[] = [];
	let k = 0;
	for (let i = 0; i < m.params.length; i++) {
		if (i === m.errorParam) continue;
		const value = toNative(`${RT.jsArg}(arguments, ${k++})`, m.params[i], missing, module, typed);
		if (value === null) return null;
		out.push(`${m.labels[i] ? `${m.labels[i]}: ` : ''}${value}`);
	}
	return out.join(', ');
}

const INTEGERS = new Set(['Int', 'Int8', 'Int16', 'Int32', 'Int64', 'UInt', 'UInt8', 'UInt16', 'UInt32', 'UInt64']);
const FLOATS = new Set(['Float', 'CGFloat', 'Double']);
const STRUCTS = new Set(['CGRect', 'CGSize', 'CGPoint', 'UIEdgeInsets']);

/** Script's value as a native parameter of this type, as the runtime marshals it; null for a type it cannot marshal here. */
function toNative(code: string, type: SwiftType, missing: ReadonlySet<string>, module: string, typed: (t: SwiftType) => SwiftType): string | null {
	if (missing.size && (type.match(/(?<![\w.])[A-Z]\w*(?:\.[A-Z]\w*)?/g) ?? []).some((n) => missing.has(n))) return null;
	let optional = /[?!]$/.test(type);
	let t = type.replace(/[?!]$/, '').replace(/^(?:@(?:escaping|Sendable)\s+)+/, '').replace(/^\((.*)\)$/, (whole, inner) => (functionParts(inner) ? inner : whole));
	const alias = lookupTypealias(module, t) ?? (t.includes('.') ? lookupTypealias(module, t.slice(t.indexOf('.') + 1)) : null);
	if (alias) {
		const resolved = typed(alias);
		if (missing.size && (resolved.match(/(?<![\w.])[A-Z]\w*(?:\.[A-Z]\w*)?/g) ?? []).some((n) => missing.has(n))) return null;
		optional ||= /[?!]$/.test(resolved);
		t = resolved.replace(/[?!]$/, '').replace(/^(?:@(?:escaping|Sendable)\s+)+/, '').replace(/^\((.*)\)$/, (whole, inner) => (functionParts(inner) ? inner : whole));
	}
	if (/->/.test(t)) {
		const block = blockOf(code, t);
		// The block typed as the property's: Swift's type checker gives up on the conditional's sendable closure otherwise.
		return block && optional ? `(${RT.jsIsNullish}(${code}) ? nil : (${block} as ${t}))` : block;
	}
	let value: string;
	if (t === 'String') value = `${RT.jsToString}(${code})`;
	else if (t === 'Bool' || t === 'ObjCBool') value = `${RT.jsTruthy}(${code})`;
	else if (INTEGERS.has(t)) value = `${RT.jsNativeIntegerArgument}(${code}, ${t}.self)`;
	else if (FLOATS.has(t)) value = `${t}(${RT.jsNativeNumber}(${RT.jsToNumber}(${code})))`;
	else if (STRUCTS.has(t)) value = `(${RT.jsNativeStruct}(${code}, ${t}.self) ?? ${t}())`;
	else if (t === 'UnsafeRawPointer') value = `${RT.jsNativeBytes}(${code})!`;
	else if (t === 'UnsafeMutableRawPointer') value = `UnsafeMutableRawPointer(mutating: ${RT.jsNativeBytes}(${code})!)`;
	else if (/^Unsafe(Mutable)?Pointer<\w+>$/.test(t)) {
		const element = /<(\w+)>/.exec(t)![1];
		const raw = `${RT.jsNativeBytes}(${code})!.assumingMemoryBound(to: ${element}.self)`;
		value = t.startsWith('UnsafeMutable') ? `UnsafeMutablePointer(mutating: ${raw})` : raw;
	} else if (/^Unsafe/.test(t) || /^\(/.test(t)) return null;
	else if (t === 'Any' || t === 'AnyObject') value = `${RT.jsToNative}(${code}) as ${t}`;
	// A Core Foundation object (`CGFont`): Swift casts to one only unconditionally.
	else if (CF_CLASSES.has(t)) value = `(${RT.jsToNative}(${code}) as! ${t})`;
	// A Foundation type shadowed by a NativeScriptKit view class of the same name (`Progress`) needs module qualification.
	else value = `${RT.jsNativeArgument}(${code}, ${metatype(t === 'Progress' ? 'Foundation.Progress' : t)})`;
	if (!optional) return value;
	return /\bas\? /.test(value) ? value : `(${RT.jsIsNullish}(${code}) ? nil : ${value})`;
}

/** A script function as a block of this type, which calls it with the block's arguments as script reads them; null for a block returning a value. */
function blockOf(code: string, type: SwiftType): string | null {
	const fn = functionParts(type.replace(/@(escaping|Sendable) /g, ''));
	if (!fn || (fn.result !== 'Void' && fn.result !== '()') || fn.params.some((p) => /->/.test(p))) return null;
	const params = fn.params.map((p, k) => `__b${k}: ${p}`);
	const args = fn.params.map((p, k) => fromNative(`__b${k}`, p));
	const report = `${RT.jsReport} { _ = try ${RT.jsCall}(__f${args.map((a) => `, ${a}`).join('')}) }`;
	return `${posted('Void', fn.params) ? RT.jsEnter : RT.jsEnterAwaiting} { [__f = ${RT.jsFlat}(${code})] (${params.join(', ')}) -> Void in ${report} }`;
}

/** A native result as script reads it. */
function fromNative(code: string, type: SwiftType): string {
	const t = type.replace(/[?!]$/, '');
	const optional = /[?!]$/.test(type);
	if (INTEGERS.has(t) || FLOATS.has(t)) return optional ? `(${code}).map { Double($0) } as Any?` : `Double(${code}) as Any?`;
	if (t === 'String' || t === 'Bool') return `${code} as Any?`;
	return `${RT.jsNativeResult}(${code})`;
}


