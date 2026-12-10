// A class declaration's methods as Kotlin: native setters and setProperty, symbol-named and abstract methods, methods and their entries by name.
import ts from 'typescript';
import { OBJECT_TO_STRING, ident, isNullable, isThisParameter, kotlinString, optionalType, substituteTypes, RT } from './syntax.ts';
import type { Translator } from './translator.ts';
import type { ClassParts } from './class-declaration.ts';
import { hasModifier, nonVirtualName } from '../semantics/ast.ts';
import { isStatic } from '../semantics/throws.ts';
import { kitMember } from '../kit/kit-index.ts';
import { runtimeKitIndex } from './core-index.ts';
import { inheritsToString, isMemoizeDecorator, programBase, toStringGivesNonString, uncheckedIteratorResult } from '../semantics/classes.ts';
import { isUntyped, spelledType } from '../semantics/types.ts';
import { isDirectSymbolMethod, literalKey } from '../semantics/lang.ts';
import { fixedKey } from '../semantics/translator-methods.ts';

export const classMethodsMethods = {
	/**
	 * `[fooProperty.setNative](value)`: the class's native setter for that registered property. The generated kit
	 * reaches any property's setter by its symbol, core's (`isUserInteractionEnabledProperty`) included.
	 */
	nativeSetterProperty(this: Translator, x: ts.Expression): string | null {
		return this.library ? null : (this.setNativeOf(x) ?? (this.generatedKit && ts.isPropertyAccessExpression(x) && x.name.text === 'setNative' && (ts.isIdentifier(x.expression) || ts.isPropertyAccessExpression(x.expression)) ? x.expression.getText().replace(/\W+/g, '_') : null));
	},

	computedMethodsCode(this: Translator, k: ClassParts): void {
		const { cls, isView, open, lines } = k;
		const setters: { property: string; method: string; param: string; key: ts.Expression }[] = [];
		let computedIdx = 0;
		for (const m of cls.members) {
			if (!ts.isMethodDeclaration(m) || !m.body || !ts.isComputedPropertyName(m.name)) continue;
			const property = this.nativeSetterProperty(m.name.expression);
			if (!property) {
				if (this.symbolMember(m.name)) continue;
				if (this.library || k.kitRoot || k.expando || this.generatedKit || k.plugin) {
					// A subclass's are named apart from its base's, which they would hide without overriding.
					const method = programBase(cls, this.checker) ? `__computed_${k.name.replace(/\W/g, '_')}_${computedIdx++}` : `__computed_${computedIdx++}`;
					lines.push('    ' + this.func(m, method, open ? 'open ' : ''));
					if (!isStatic(m) && !m.parameters.some((p) => p.dotDotDotToken) && !this.generics(m) && !this.readsArguments(m)) {
						k.dynMethods.push({ name: method, key: this.propertyKey(m.name.expression), fixed: fixedKey(m.name.expression, this.checker), params: m.parameters.map((p) => this.paramType(p)), unread: m.parameters.map((p) => this.unreadParameter(m, p)), ret: this.returnTypeOf(m) });
					}
					continue;
				}
				throw this.error(m.name, 'a computed method name', 'computed-member');
			}
			const method = `__setNative_${property}`;
			let baseSetter: ts.MethodDeclaration | undefined;
			for (let b = programBase(cls, this.checker); b; b = programBase(b, this.checker)) {
				const found = b.members.find((bm): bm is ts.MethodDeclaration => ts.isMethodDeclaration(bm) && !!bm.body && ts.isComputedPropertyName(bm.name) && this.nativeSetterProperty(bm.name.expression) === property);
				if (found) baseSetter = found;
			}
			const alignedParam = baseSetter ? (baseSetter.parameters[0] ? this.paramType(baseSetter.parameters[0]) : 'Unit') : m.parameters[0] ? this.paramType(m.parameters[0]) : 'Unit';
			setters.push({ property, method, param: alignedParam, key: m.name.expression });
			if (baseSetter && (baseSetter.parameters.length !== m.parameters.length || baseSetter.parameters.some((p, idx) => this.paramType(p) !== this.paramType(m.parameters[idx])) || this.returnTypeOf(baseSetter) !== this.returnTypeOf(m))) {
				lines.push(this.appOverride(m, baseSetter, method));
			} else {
				lines.push('    ' + this.func(m, method, baseSetter ? 'override ' : open ? 'open ' : ''));
			}
		}
		// The generated kit applies a property as core does: through the method its `setNative` symbol names (`jsGet`, below).
		if (setters.length && !this.generatedKit) {
			if (!isView) throw this.error(cls, 'native setters on a class that is not a view');
			lines.push('    override fun setProperty(name: String, value: Any?) {', '        when (name) {');
			for (const st of setters) {
				const call = st.param === 'Unit' ? `${st.method}()` : `${st.method}(${this.fromAnyCode('value', st.param, true)})`;
				// What a native setter throws is reported, as core reports an error applying a property.
				lines.push(`            ${kotlinString(st.property)} -> ${RT.jsReport} { ${call} }`);
			}
			lines.push('            else -> super.setProperty(name, value)', '        }', '    }');
		}
		if (this.generatedKit) {
			for (const st of setters) k.dynMethods.push({ name: st.method, key: `(${this.expr(st.key)} as JSSymbol).key`, fixed: fixedKey(st.key, this.checker), params: st.param === 'Unit' ? [] : [st.param], ret: 'Unit' });
		}
	},

	methodMembersCode(this: Translator, k: ClassParts): void {
		for (const m of k.cls.members) if (ts.isMethodDeclaration(m)) this.methodMemberCode(k, m);
	},

	methodMemberCode(this: Translator, k: ClassParts, m: ts.MethodDeclaration): void {
		const { cls, plugin, kitRoot, memberOpen, overridden, lines } = k;
		const { inherited } = k.layout;
		const c = this.checker;
		if (m.body && ts.isComputedPropertyName(m.name) && (this.nativeSetterProperty(m.name.expression) || (!this.symbolMember(m.name) && (this.library || k.kitRoot || k.expando || this.generatedKit || k.plugin)))) return;
		if (!m.body && hasModifier(m, ts.SyntaxKind.AbstractKeyword)) return this.abstractMethodCode(k, m);
		if (!m.body) return;
		const keyed = this.symbolMember(m.name);
		if (this.symbolMethodCode(k, m, keyed)) return;
		if (keyed && isDirectSymbolMethod(keyed.member)) {
			if (isStatic(m)) {
				this.indent = '        ';
				k.statics.push('        ' + this.func(m, keyed.member));
				this.indent = '    ';
			} else lines.push('    ' + this.func(m, keyed.member, memberOpen));
			return;
		}
		if (keyed) throw this.error(m.name, 'a method named by this symbol', 'computed-member');
		const n = literalKey(m.name, this.checker) ?? m.name.getText();
		const overriddenBySubclass = this.subclassMethods(cls).has(n);
		if (plugin && !this.library && !inherited.has(n) && !overriddenBySubclass && n !== 'toJSON' && n !== 'valueOf' && n !== 'toString' && !(kitRoot && this.core?.kitMember(kitRoot, n)) && !this.facts.isNamed(n)) return;
		if (isStatic(m)) {
			const clash = cls.members.some((x) => {
				if (!isStatic(x) || !(ts.isPropertyDeclaration(x) || ts.isAccessor(x)) || !x.name || !ts.isIdentifier(x.name)) return false;
				const p = x.name.text;
				const cap = p[0].toUpperCase() + p.slice(1);
				return n === `get${cap}` || n === `set${cap}` || (/^is[A-Z]/.test(p) && n === p);
			});
			this.indent = '        ';
			if (this.reassignedStaticMethods().has(m) && !this.generics(m) && !m.parameters.some((p) => p.dotDotDotToken) && !this.readsArguments(m)) {
				const slot = `__override_${n.replace(/\W/g, '_')}`;
				const fnCode = this.func(m, ident(n), clash ? `@JvmName("__fn_${n}") ` : '');
				const ret = this.returnTypeOf(m);
				const argNames = m.parameters.filter((p) => !isThisParameter(p)).map((p, idx) => (ts.isIdentifier(p.name) ? ident(p.name.text) : `__p${idx}`));
				const invoke = `${RT.jsCall}(it${argNames.length ? `, ${argNames.join(', ')}` : ''})`;
				const dispatch = ret === 'Unit' ? `${slot}?.let { ${invoke}; return }` : `${slot}?.let { return ${isUntyped(spelledType(ret)) ? invoke : this.fromAnyCode(invoke, ret, true)} }`;
				const brace = fnCode.indexOf('{');
				k.statics.push(`        var ${slot}: Any? = null`);
				k.statics.push('        ' + (brace >= 0 ? `${fnCode.slice(0, brace + 1)}\n            ${dispatch}${fnCode.slice(brace + 1)}` : fnCode));
			} else {
				k.statics.push('        ' + this.func(m, ident(n), clash ? `@JvmName("__fn_${n}") ` : ''));
			}
			this.indent = '    ';
			return;
		}
		if (n === 'toString' && !m.parameters.length) {
			const object = toStringGivesNonString(m, c);
			lines.push('    ' + this.func(m, object ? OBJECT_TO_STRING : 'toString', !object || inheritsToString(cls, c) ? 'override ' : memberOpen));
			return;
		}
		const kit = kitRoot ? (this.core ? this.core.kitMember(kitRoot, n) : kitMember(runtimeKitIndex(this.config.adapter.kit), kitRoot, n)) : null;
		if (kit && kit.kind === 'func' && !kit.static) {
			lines.push(this.kitOverride(m, kit));
			return;
		}
		if (this.nonVirtualEntry(m)) lines.push('    ' + this.func(m, ident(nonVirtualName(n, cls.name?.text ?? k.name))));
		// An override whose parameters TypeScript types more narrowly than the method it overrides: the base's Kotlin signature.
		// The signature Kotlin has is the topmost declaration's: each override in between takes it too.
		let base = k.base && inherited.has(n) ? this.inheritedMethod(cls, n) : undefined;
		for (let up = base && this.inheritedMethod(base.parent as ts.ClassLikeDeclaration, n); up; up = this.inheritedMethod(up.parent as ts.ClassLikeDeclaration, n)) base = up;
		// Library mode: an override taking more parameters than the method it overrides (`accessibilityScreenChanged(refocus)`) is an
		// overload of its own, which the overridden signature calls and subclasses taking as many override in turn.
		if (this.library && base && m.parameters.length > base.parameters.length && !m.parameters.some((p) => p.dotDotDotToken) && !this.readsArguments(m)) {
			let wider: ts.MethodDeclaration | undefined;
			for (let up = this.inheritedMethod(cls, n); up && up !== base && !wider; up = this.inheritedMethod(up.parent as ts.ClassLikeDeclaration, n)) if (up.parameters.length === m.parameters.length) wider = up;
			if (wider && !wider.parameters.some((p, k) => this.paramType(p) !== this.paramType(m.parameters[k])) && this.returnTypeOf(wider) === this.returnTypeOf(m)) this.takeBaseNames(m, this.paramNames(wider));
			if (wider) lines.push(wider.parameters.some((p, k) => this.paramType(p) !== this.paramType(m.parameters[k])) || this.returnTypeOf(wider) !== this.returnTypeOf(m) ? this.appOverride(m, wider) : '    ' + this.func(m, this.methodIdent(n), 'override '));
			else lines.push(this.overloadBridge(m, base), '    ' + this.func(m, this.methodIdent(n), 'open '));
			return;
		}
		const args = base ? this.baseTypeArgs(cls, base.parent as ts.ClassLikeDeclaration) : new Map<string, string>();
		if (base && (base.parameters.length !== m.parameters.length || base.parameters.some((p, k) => substituteTypes(this.paramType(p), args) !== this.paramType(m.parameters[k])) || substituteTypes(this.returnTypeOf(base), args) !== this.returnTypeOf(m))) {
			lines.push(this.appOverride(m, base));
			return;
		}
		// `equals(value)`: Kotlin's own `equals`, which it overrides.
		const kotlinEquals = this.library && n === 'equals' && m.parameters.length === 1 && isUntyped(spelledType(this.paramType(m.parameters[0]))) && this.returnTypeOf(m) === 'Boolean';
		if (kotlinEquals) this.takeBaseNames(m, ['other']);
		else if (base) this.takeBaseNames(m, this.paramNames(base));
		// A template's own bindings and handlers (`$b0`, `$e1`) are read only by the module's generated views.
		const own = !overridden.has(n) && /^\$[be]\d+$/.test(n) ? 'internal ' : '';
		const missingKitOverride = overridden.has(n) && !base && !!kitRoot && !kit;
		const { mod: baseMod, jvm: jvmMethodClash } = this.methodJvmClash(cls, m, n, overridden.has(n), kitRoot, kotlinEquals ? 'override ' : missingKitOverride ? memberOpen : this.memberMods(k, n));
		const methodMod = (this.erasedSignatureMethods.has(m) ? `@JvmName("${n}__typed") ` : jvmMethodClash) + own + baseMod;
		if (!this.generics(m) && isMemoizeDecorator(m, this.checker)) {
			const ret = this.returnTypeOf(m);
			const safe = n.replace(/\W/g, '_');
			const readSlot = isNullable(ret) ? `this.__memo_${safe}` : `this.__memo_${safe}!!`;
			if (ret !== 'Unit') lines.push(`    private var __memo_${safe}: ${optionalType(ret)} = null`);
			lines.push(`    private var __memo_${safe}_set = false`, `    private fun __memo_compute_${safe}()${ret === 'Unit' ? '' : `: ${ret}`} ${this.functionBody(m, ret, '    ')}`);
			lines.push(`    ${methodMod}fun ${this.methodIdent(n)}()${ret === 'Unit' ? '' : `: ${ret}`} { if (!this.__memo_${safe}_set) { ${ret !== 'Unit' ? `this.__memo_${safe} = ` : ''}this.__memo_compute_${safe}(); this.__memo_${safe}_set = true }${ret !== 'Unit' ? `; return ${readSlot}` : ''} }`);
		} else lines.push('    ' + this.func(m, this.methodIdent(n), methodMod));
		// A plugin's objects are read untyped too (`handler.attachToView(view)` on an `any`): their methods by name.
		if (plugin && !this.generics(m)) {
			const rest = m.parameters.some((p) => p.dotDotDotToken);
			k.dynMethods.push({ name: n, params: m.parameters.filter((p) => !isThisParameter(p)).map((p) => this.paramType(p)), rest, readsArguments: this.readsArguments(m), ret: this.returnTypeOf(m) });
		}
	},

	abstractMethodCode(this: Translator, k: ClassParts, m: ts.MethodDeclaration): void {
		if (ts.isComputedPropertyName(m.name)) return;
		const ret = this.returnTypeOf(m);
		k.lines.push(`    ${k.overridden.has(m.name.getText()) ? 'override ' : ''}abstract fun ${ident(m.name.getText())}(${this.params(m, false)})${ret === 'Unit' ? '' : `: ${ret}`}`);
	},

	/** A method named by a symbol (`[Symbol.iterator]()`): false where the method is not one. */
	symbolMethodCode(this: Translator, k: ClassParts, m: ts.MethodDeclaration, keyed: { member: string; key: string | null; fixed: boolean; either: boolean } | null): boolean {
		const { cls, supertypes, lines } = k;
		const { inherited } = k.layout;
		if (keyed?.member === 'jsToPrimitive') {
			const ret = this.returnTypeOf(m);
			lines.push('    ' + this.func(m, '__symbol_toPrimitive'));
			const call = `__symbol_toPrimitive(${m.parameters.length ? 'hint' : ''})`;
			lines.push(`    override fun jsToPrimitive(hint: String): Any? = ${ret === 'Unit' ? `kotlin.run { ${call}; null }` : call}`);
			supertypes.push('JSToPrimitive');
			return true;
		}
		if (keyed?.member === 'jsSymbolIterator' || keyed?.member === 'jsSymbolAsyncIterator') {
			lines.push('    ' + this.func(m, keyed.member));
			const async = keyed.member === 'jsSymbolAsyncIterator';
			supertypes.push(async ? 'JSAsyncIterableValue' : 'JSIterableValue');
			const made = async ? 'jsSymbolAsyncIterator()' : 'jsSymbolIterator()';
			const ret = this.returnTypeOf(m);
			const rawExpr = ret === 'Unit' ? `kotlin.run { ${made}; null }` : made;
			const iterator = !async && uncheckedIteratorResult(m, this.checker) ? `${RT.jsIteratorResult}(${rawExpr})` : this.library ? `(${made} ?: ${RT.jsNoIterator}())` : made;
			lines.push(async ? `    override fun jsAnyAsyncIterator(): JSAsyncIteratorProtocol = ${iterator}` : `    override fun jsAnyIterator(): JSIteratorProtocol = ${iterator}`);
			if (!async) lines.push(`    override fun jsRawIterator(): Any? = ${rawExpr}`);
			return true;
		}
		if (keyed?.key) {
			// An override of a symbol-named method takes the topmost declaration's Kotlin signature.
			let root = inherited.has(m.name.getText()) ? this.inheritedMethod(cls, m.name.getText()) : undefined;
			for (let up = root && this.inheritedMethod(root.parent as ts.ClassLikeDeclaration, m.name.getText()); up; up = this.inheritedMethod(up.parent as ts.ClassLikeDeclaration, m.name.getText())) root = up;
			const kitSym = !root && k.kitRoot ? this.core?.kitMember(k.kitRoot, keyed.member) : null;
			// Called by its symbol with the Kotlin signature it has: the overridden one's.
			const sig = root && root !== m ? root : m;
			const dynOk = !isStatic(m) && !sig.parameters.some((p) => p.dotDotDotToken) && !this.generics(sig) && !this.readsArguments(sig);
			let dynMember = keyed.member;
			if (kitSym && kitSym.kind === 'func' && !kitSym.static && kitSym.type.trim() !== this.returnTypeOf(m)) {
				lines.push(this.kitOverride(m, kitSym, keyed.member));
			} else if (root && (root.parameters.length !== m.parameters.length || root.parameters.some((p, k) => this.paramType(p) !== this.paramType(m.parameters[k])) || this.returnTypeOf(root) !== this.returnTypeOf(m))) lines.push(this.appOverride(m, root, keyed.member));
			else {
				if (root) this.takeBaseNames(m, this.paramNames(root));
				const mods = kitSym ? 'override ' : this.memberMods(k, m.name.getText());
				// Non-virtual trampoline for `open`/`override` symbol-named methods so `super.jsGet(sym)` calls this class's own body instead of dispatching back into a subclass override.
				if (dynOk && (mods.includes('open') || mods.includes('override'))) {
					dynMember = `${keyed.member}__own`;
					lines.push('    ' + this.func(m, dynMember, 'private '));
					const ret = this.returnTypeOf(m);
					const pNames = m.parameters.filter((p) => !isThisParameter(p)).map((p, idx) => this.baseParamNames.get(p) ?? (ts.isIdentifier(p.name) ? ident(p.name.text) : `__p${idx}`));
					lines.push(`    ${mods}fun ${keyed.member}(${this.params(m, false, mods.includes('override'))})${ret === 'Unit' ? '' : `: ${ret}`} = ${dynMember}(${pNames.join(', ')})`);
				} else if (k.plugin && !this.library && !kitSym && !root && keyed.member.endsWith('_getDefault') && !m.parameters.length && !mods.includes('open') && !mods.includes('override')) {
					lines.push(`    fun ${keyed.member}(): Any? ${this.functionBody(m, 'Any?', '    ')}`);
				} else {
					lines.push('    ' + this.func(m, keyed.member, mods));
				}
			}
			if (dynOk) {
				const key = keyed.fixed ? keyed.key : this.capturedSymbolKey(k, keyed.key);
				k.dynMethods.push({ name: dynMember, key, fixed: keyed.fixed, either: keyed.either, maybeUndefined: keyed.key.includes('?: "undefined"'), params: sig.parameters.map((p) => this.paramType(p)), unread: m.parameters.map((p) => this.unreadParameter(m, p)), ret: this.returnTypeOf(sig) });
			}
			return true;
		}
		return false;
	},

	methodsByNameCode(this: Translator, k: ClassParts): void {
		const { cls, plugin, kitRoot, byName, droppedProtocolMembers, dynMethods } = k;
		const { inherited } = k.layout;
		// Library mode: every method of the class is read by name as well (`font.getAndroidTypeface()` on an untyped font), overrides included.
		if (this.library || byName || droppedProtocolMembers.size > 0 || this.membersByName(cls) || this.states.downcastClass(cls) || this.states.byNameClass(cls)) {
			const addMethod = (m: ts.MethodDeclaration) => {
				if (!m.body || isStatic(m) || ts.isComputedPropertyName(m.name) || ts.isPrivateIdentifier(m.name) || this.generics(m) || m.parameters.some((p) => p.dotDotDotToken) || this.readsArguments(m)) return;
				const n = literalKey(m.name, this.checker) ?? m.name.getText();
				if (dynMethods.some((d) => d.name === n && !d.key) || n === 'toString' || n === 'equals') return;
				if (!droppedProtocolMembers.has(n) && !this.memberByName(cls, n) && !this.states.byNameMember(cls, n)) return;
				// A plugin's method nothing names is not compiled; one overriding the kit's is read through the kit's own table.
				const overriddenBySubclass = this.subclassMethods(cls).has(n);
				if (plugin && !this.library && !inherited.has(n) && !overriddenBySubclass && n !== 'toJSON' && n !== 'valueOf' && n !== 'toString' && !(kitRoot && this.core?.kitMember(kitRoot, n)) && !this.facts.isNamed(n)) return;
				if (!this.library && kitRoot && this.core?.kitMember(kitRoot, n)) return;
				let root: ts.MethodDeclaration = m;
				for (let up = this.inheritedMethod(cls, n); up; up = this.inheritedMethod(up.parent as ts.ClassLikeDeclaration, n)) root = up;
				if (root.parameters.length !== m.parameters.length || this.generics(root)) return;
				dynMethods.push({ name: n, params: root.parameters.map((p) => this.paramType(p)), defaults: root.parameters.map((p) => (this.constantDefault(p) ? this.stored(p.initializer!, p, this.paramType(p)) : undefined)), ret: this.returnTypeOf(root) });
			};
			for (const m of cls.members) if (ts.isMethodDeclaration(m)) addMethod(m);
			for (const n of droppedProtocolMembers) {
				if (dynMethods.some((d) => d.name === n && !d.key)) continue;
				const inh = this.inheritedMethod(cls, n);
				if (inh) addMethod(inh);
			}
		}
	},
};
