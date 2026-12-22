// JavaScript's library as the Kotlin backend names it: the runtime's classes and functions for the library's globals,
// constants and functions, and the core classes kit-android names otherwise.
import type { MathOp } from '../semantics/apis/math.ts';
import { BUFFER_TYPES, SHARED_LIB_CONSTANTS } from '../semantics/globals.ts';
import { RT } from './syntax.ts';

// No prototype: a name like `toString` is no error class.
export const BUILTIN_CLASSES: Record<string, string> = Object.assign(Object.create(null), { Promise: 'JSPromise<*>', Array: 'JSArray<*>', Map: 'JSMap<*, *>', Set: 'JSSet<*>', Date: 'JSDate', RegExp: 'JSRegExp' }, Object.fromEntries([...BUFFER_TYPES].map((n) => [n, `JS${n}`])));
/** Core classes kit-android implements under another name. */
export const KIT_NAMES_ANDROID: Record<string, string> = { ViewCommon: 'View', EditableTextBase: 'TextBase', LayoutBaseCommon: 'LayoutBase' };

/** `Math`'s functions, as Kotlin calls them (fully qualified so a class field or local named `Math` never shadows `java.lang.Math`). */
export const MATH: { readonly [Op in MathOp]: string } = {
	floor: 'java.lang.Math.floor',
	ceil: 'java.lang.Math.ceil',
	abs: 'java.lang.Math.abs',
	sqrt: 'java.lang.Math.sqrt',
	cbrt: 'java.lang.Math.cbrt',
	trunc: RT.jsTrunc,
	sin: 'java.lang.Math.sin',
	cos: 'java.lang.Math.cos',
	tan: 'java.lang.Math.tan',
	asin: 'java.lang.Math.asin',
	acos: 'java.lang.Math.acos',
	atan: 'java.lang.Math.atan',
	exp: 'java.lang.Math.exp',
	log: 'java.lang.Math.log',
	log2: RT.jsLog2,
	log10: 'java.lang.Math.log10',
	log1p: 'java.lang.Math.log1p',
	expm1: 'java.lang.Math.expm1',
	sinh: 'java.lang.Math.sinh',
	cosh: 'java.lang.Math.cosh',
	tanh: 'java.lang.Math.tanh',
	sign: RT.jsSign,
	round: RT.jsRound,
	fround: RT.jsFround,
	clz32: RT.jsClz32,
	atan2: 'java.lang.Math.atan2',
	imul: RT.jsImul,
	pow: RT.jsPow,
	hypot: RT.jsHypot,
	max: RT.jsMathMax,
	min: RT.jsMathMin,
	random: 'java.lang.Math.random()',
};

/** `Math`'s functions of a spread list (`Math.max(...xs)`). */
export const MATH_OF_SPREAD: { readonly [Op in MathOp]?: string } = { max: RT.jsMathMaxOf, min: RT.jsMathMinOf };

export const LIB_CONSTANTS: Record<string, string> = {
	'Math.PI': 'java.lang.Math.PI',
	'Math.E': 'java.lang.Math.E',
	'Math.LN2': '0.6931471805599453',
	'Math.LN10': '2.302585092994046',
	'Math.LOG2E': '1.4426950408889634',
	'Math.LOG10E': '0.4342944819032518',
	'Math.SQRT2': '1.4142135623730951',
	'Math.SQRT1_2': '0.7071067811865476',
	'Number.MAX_SAFE_INTEGER': '9007199254740991.0',
	'Number.MIN_SAFE_INTEGER': '-9007199254740991.0',
	'Number.EPSILON': 'java.lang.Math.ulp(1.0)',
	'Number.MAX_VALUE': 'Double.MAX_VALUE',
	'Number.MIN_VALUE': 'Double.MIN_VALUE',
	'Number.POSITIVE_INFINITY': 'Double.POSITIVE_INFINITY',
	'Number.NEGATIVE_INFINITY': 'Double.NEGATIVE_INFINITY',
	'Number.NaN': 'Double.NaN',
	...SHARED_LIB_CONSTANTS,
};
