// A class declaration's constructors as Kotlin: its own (with the private one statements before `super(…)` need), the one its base or Error gives it, and the one a literal makes it with.
import ts from 'typescript';
import { ERRORS } from '../semantics/globals.ts';
import { assignsTo, ident, kotlinString, optionalType, splitTopLevel, RT } from './syntax.ts';
import type { Translator } from './translator.ts';
import type { ClassParts } from './class-declaration.ts';
import { notesNull } from '../semantics/shapes.ts';
import { isConstant } from '../semantics/lang.ts';
import { boundNames, thisInSuperClosures, withNodeSubst } from '../semantics/ast.ts';
import { constructorOf, rootErrorBase } from '../semantics/classes.ts';

/** `@JvmOverloads ` for a Kotlin constructor whose signature has default parameter values, unless it would clash with `constructor(__literal: Unit)`. */
function jvmOverloads(signature: string, literalMade: boolean): string {
	const params = splitTopLevel(signature)
		.map((p) => p.trim())
		.filter(Boolean);
	const hasDefault = params.some((p) => /=(?!=)/.test(p.replace(/"(?:\\.|[^"])*"|'(?:\\.|[^'])*'/g, '')));
	if (!hasDefault) return '';
	if (literalMade && params.length >= 1 && /^[^=:]+:\s*Unit\s*(=|$)/.test(params[0])) return '';
	return '@JvmOverloads ';
}

export const classConstructorMethods = {
	constructorMembersCode(this: Translator, k: ClassParts): void {
		const { cls, appBase, base, isError, lines } = k;
		const { ctor } = k.layout;
		const baseCtor = appBase && constructorOf(appBase, this.checker);
		const early = this.statementsBeforeSuper(k.layout);
		if (ctor && early) this.beforeSuperInitCode(k, ctor, early);
		else if (ctor) this.declaredInitCode(k, ctor);
		else if (base) {
			const level = this.levelStart(cls);
			if (baseCtor) {
				const baseSig = this.params(baseCtor, false);
				lines.push(`    ${jvmOverloads(baseSig, k.literalMade)}constructor(${baseSig}) : super(${this.readsArguments(baseCtor) ? '__arguments' : baseCtor.parameters.map((p) => ident((p.name as ts.Identifier).text)).join(', ')})${level.length ? ' {' : ''}`, ...(level.length ? [...level, '    }'] : []));
			}
			// `new HttpError(message, { cause })` of a class that declares no constructor: Error's.
			else if (isError && base !== 'JSAggregateError') lines.push(`    @JvmOverloads constructor(message: Any? = null, options: Any? = null) : super(if (message == null) "" else ${RT.jsToString}(message), ${RT.jsGetIfPresent}(options, "cause"))`);
			else if (appBase && (rootErrorBase(appBase, this.checker) ?? 'JSAggregateError') !== 'JSAggregateError') lines.push(`    @JvmOverloads constructor(message: Any? = null, options: Any? = null) : super(message, options)${level.length ? ' {' : ''}`, ...(level.length ? [...level, '    }'] : []));
			else if (k.collection) {
				lines.push(`    constructor() : super()${level.length ? ' {' : ''}`, ...(level.length ? [...level, '    }'] : []));
				const mapArgs = /^JSMap<(.*)>$/.exec(k.collection)?.[1];
				const setArg = /^JSSet<(.*)>$/.exec(k.collection)?.[1];
				if (mapArgs) {
					const [kt, vt] = splitTopLevel(mapArgs);
					lines.push(`    constructor(entries: Iterable<Pair<${kt}, ${vt}>>) : super(entries)${level.length ? ' {' : ''}`, ...(level.length ? [...level, '    }'] : []));
				} else if (setArg) {
					lines.push(`    constructor(values: Iterable<${setArg}>) : super(values)${level.length ? ' {' : ''}`, ...(level.length ? [...level, '    }'] : []));
				}
			} else lines.push(`    constructor() : super()${level.length ? ' {' : ''}`, ...(level.length ? [...level, '    }'] : []));
		} else if (k.literalMade) {
			const body = [...this.levelStart(cls), ...k.initsAfterParamProps];
			lines.push(...(body.length ? ['    constructor() {', ...body, '    }'] : ['    constructor()']));
		}
		this.literalInitCode(k);
	},

	beforeSuperInitCode(this: Translator, k: ClassParts, ctor: ts.ConstructorDeclaration, early: { pre: ts.Statement[]; superCall: ts.CallExpression; rest: ts.Statement[] }): void {
		const { cls, initsAfterParamProps, lines } = k;
		const { paramProps } = k.layout;
		// Statements before `super(…)` (Kotlin's delegation comes first) run in a function of the class's; the
		// super arguments, the parameters and the locals they declare go to a private constructor, which runs the rest.
		const { pre, superCall, rest } = early;
		const helper = `__beforeSuper${this.tmp++}`;
		const names = ctor.parameters.map((p, k) => (ts.isIdentifier(p.name) ? ident(p.name.text) : `__p${k}`));
		const locals = pre.flatMap((st) => (ts.isVariableStatement(st) ? st.declarationList.declarations.flatMap((d) => boundNames(d.name)) : []));
		const sig = this.checker.getResolvedSignature(superCall);
		const superTypes = (sig?.getParameters() ?? []).slice(0, superCall.arguments.length).map((p) => {
			const d = p.valueDeclaration;
			const t = this.type(this.checker.getTypeOfSymbolAtLocation(p, superCall), superCall);
			// As `args` passes them: optional where the program's constructor declares no constant default.
			const declared = !!d && ts.isParameter(d) && !d.getSourceFile().isDeclarationFile;
			return (declared && (d as ts.ParameterDeclaration).questionToken) || (declared && (d as ts.ParameterDeclaration).initializer && !isConstant((d as ts.ParameterDeclaration).initializer!)) ? optionalType(t) : t;
		});
		this.indent = '            ';
		const helperBody = this.inFunction('Unit', () => [...this.paramPrelude(ctor), ...this.statements(pre)]);
		const superThisNodes = thisInSuperClosures(superCall.arguments);
		const selfBox = superThisNodes.length ? `__superSelf${this.tmp++}` : null;
		const selfType = cls.typeParameters?.length ? `${ident(k.name)}<${cls.typeParameters.map((tp) => tp.name.text).join(', ')}>` : ident(k.name);
		if (selfBox) helperBody.push(`            val ${selfBox} = arrayOfNulls<Any?>(1)`);
		const superArgs = withNodeSubst(this.subst, superThisNodes, selfBox ? `(${selfBox}[0] as ${selfType})` : null, () => superCall.arguments.map((a) => this.restArgument(superCall, a, 'Any?')));
		k.statics.push(`        private fun ${helper}(${this.params(ctor, true)}): Array<Any?> {`, ...helperBody, `            return arrayOf(${[...superArgs, ...names, ...locals.map((n) => ident(n.text)), ...(selfBox ? [selfBox] : [])].join(', ')})`, '        }');
		this.indent = '        ';
		const restBody = this.inFunction('Unit', () => {
			const bindSelf = selfBox ? [`        (__s[${superArgs.length + names.length + locals.length}] as Array<Any?>)[0] = this`] : [];
			const binds = [...bindSelf, ...ctor.parameters.map((p, k) => `        ${assignsTo(ctor.body!, this.checker.getSymbolAtLocation(p.name), this.checker) ? 'var' : 'val'} ${names[k]}: ${this.paramType(p)} = (__s[${superArgs.length + k}] as ${this.paramType(p)})`), ...locals.map((n, k) => `        var ${ident(n.text)}: ${optionalType(this.typeOf(n))} = (__s[${superArgs.length + names.length + k}] as ${optionalType(this.typeOf(n))})`)];
			const own = paramProps.map((p) => `        this.${ident((p.name as ts.Identifier).text)} = ${ident((p.name as ts.Identifier).text)}`);
			const notes = this.keyNotes;
			this.keyNotes = this.initKeyNotes(cls);
			try {
				return [...binds, ...this.levelStart(cls), ...own, ...initsAfterParamProps, ...this.statements(rest)];
			} finally {
				this.keyNotes = notes;
			}
		});
		for (const n of locals) {
			const sym = this.checker.getSymbolAtLocation(n);
			if (sym) this.nullableDecls.add(sym);
		}
		this.indent = '    ';
		const earlySig = this.params(ctor, false);
		lines.push(`    ${jvmOverloads(earlySig, k.literalMade)}constructor(${earlySig}) : this(${helper}(${names.join(', ')}), Unit)`);
		const superDelegation = k.isError && k.base !== 'JSAggregateError'
			? superArgs.map((_, idx) => (idx === 0 ? `if (__s[0] == null) "" else ${RT.jsToString}(__s[0])` : `${RT.jsGetIfPresent}(__s[${idx}], "cause")`)).join(', ')
			: superTypes.map((t, k) => this.fromAnyCode(`__s[${k}]`, t, true)).join(', ');
		lines.push(`    private constructor(__s: Array<Any?>, @Suppress("UNUSED_PARAMETER") __m: Unit) : super(${superDelegation}) {`, ...restBody, '    }');
	},

	declaredInitCode(this: Translator, k: ClassParts, ctor: ts.ConstructorDeclaration): void {
		const { cls, appBase, base, kitRoot, isError, narrowedParams, initsAfterParamProps } = k;
		const { paramProps, superAt, superCall } = k.layout;
		// Before the body: the signature decides which parameters Kotlin holds nullable, which the body's reads follow.
		const signature = this.params(ctor, false);
		const body = this.inFunction('Unit', () => {
			this.indent = '        ';
			const out: string[] = [...this.paramPrelude(ctor)];
			const stmts = [...ctor.body!.statements];
			if (superAt > 0) throw this.error(stmts[0], 'statements before super() in a constructor');
			const own = paramProps.flatMap((p) => {
				const n = ident((p.name as ts.Identifier).text);
				if (!this.states.nullishHeld(p)) return [`        this.${n} = ${narrowedParams.has(p) ? `(${n} as ${narrowedParams.get(p)})` : n}`];
				const note = notesNull(this.shapePlan(cls)?.fieldNulls.get((p.name as ts.Identifier).text)) ? [`        jsNulls = ${RT.jsNoteNull}(jsNulls, ${kotlinString((p.name as ts.Identifier).text)}, ${n}.jsAny)`] : [];
				return [`        this.${n} = ${n}.${this.isAny(p.name) ? 'jsAny' : 'optional'}`, ...note];
			});
			const notes = this.keyNotes;
			this.keyNotes = this.initKeyNotes(cls);
			try {
				out.push(...this.levelStart(cls), ...own, ...initsAfterParamProps, ...this.statements(stmts.slice(superAt + 1)));
			} finally {
				this.keyNotes = notes;
			}
			return out;
		});
		const errorName = isError ? Object.keys(ERRORS).find((k) => ERRORS[k] === base) : undefined;
		// Defaulted constructor parameters are rebound in the body, after `: super(...)` runs: apply their defaults to any reads in `super(...)`.
		const superSubst: ts.Node[] = [];
		if (superCall) {
			const defaulted = new Map<ts.Symbol, string>();
			for (const p of ctor.parameters) {
				if (p.initializer && !this.constantDefault(p) && ts.isIdentifier(p.name) && !this.states.nullishHeld(p)) {
					const sym = this.checker.getSymbolAtLocation(p.name);
					if (sym) defaulted.set(sym, `(${ident(p.name.text)} ?: ${this.stored(p.initializer, p, this.typeOf(p.name))})`);
				}
			}
			if (defaulted.size) {
				const mark = (n: ts.Node): void => {
					if (ts.isIdentifier(n) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) {
						const sym = this.resolve(n);
						const rep = sym ? defaulted.get(sym) : undefined;
						if (rep && !this.subst.has(n)) {
							this.subst.set(n, rep);
							superSubst.push(n);
						}
						return;
					}
					if (!ts.isFunctionLike(n)) ts.forEachChild(n, mark);
				};
				for (const a of superCall.arguments) mark(a);
			}
		}
		const superThisNodes = superCall ? thisInSuperClosures(superCall.arguments) : [];
		const selfBox = superThisNodes.length ? `__superSelf${this.tmp++}` : null;
		const selfType = cls.typeParameters?.length ? `${ident(k.name)}<${cls.typeParameters.map((tp) => tp.name.text).join(', ')}>` : ident(k.name);
		if (selfBox) {
			for (const n of superThisNodes) {
				this.subst.set(n, `(${selfBox}[0] as ${selfType})`);
				superSubst.push(n);
			}
		}
		let superArgs: string[];
		try {
			superArgs = !superCall ? [] : errorName ? this.errorArgs(errorName, superCall.arguments) : !appBase && k.collection && superCall.arguments.length === 1 && /^JS(Map|Set)</.test(k.collection) ? [this.iterable(superCall.arguments[0])] : kitRoot && !appBase && this.core?.superArgs ? this.core.superArgs(kitRoot, superCall, this.args(superCall)) : this.args(superCall);
		} finally {
			for (const n of superSubst) this.subst.delete(n);
		}
		const delegation = superCall ? ` : super(${superArgs.join(', ')})` : base ? ' : super()' : '';
		this.indent = '    ';
		const overloads = jvmOverloads(signature, k.literalMade);
		if (selfBox) {
			const fwdNames = this.readsArguments(ctor) ? ['__arguments'] : ctor.parameters.map((p, idx) => (ts.isIdentifier(p.name) ? ident(p.name.text) : `__p${idx}`));
			const privParams = [
				...splitTopLevel(signature)
					.map((p) => p.trim())
					.filter(Boolean)
					.map((p) => p.replace(/\s*=\s*[\s\S]*$/, '')),
				`${selfBox}: Array<Any?>`,
			].join(', ');
			k.lines.push(`    ${overloads}constructor(${signature}) : this(${[...fwdNames, 'arrayOfNulls<Any?>(1)'].join(', ')})`);
			k.lines.push(`    private constructor(${privParams})${delegation} {`, `        ${selfBox}[0] = this`, ...body, '    }');
		} else {
			k.lines.push(`    ${overloads}constructor(${signature})${delegation} {`, ...body, '    }');
		}
	},

	literalInitCode(this: Translator, k: ClassParts): void {
		// The constructor a literal's object is made with (`classLiteral`).
		if (k.literalMade) k.lines.push('    constructor(@Suppress("UNUSED_PARAMETER") __literal: Unit)');
	},
};
