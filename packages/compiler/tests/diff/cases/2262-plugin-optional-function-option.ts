// @plugin-both
// A plugin's optional function option, as a chart's axis value transform: omitted, given as a function, or compiled
// from its source; held, passed on untyped, called through `?.`, and given undefined where a function is typed.
import { ValueFormatter, apply, described } from './helpers/plugin/value-transform.ts';

const plain = new ValueFormatter();
const suffixed = new ValueFormatter('%');
const doubled = new ValueFormatter('x', (y) => y * 2);
const compiled = new ValueFormatter(undefined, undefined, '3');
console.log(plain.format(5), suffixed.format(5), doubled.format(5), compiled.format(5));
console.log(plain.hasTransform(), doubled.hasTransform(), compiled.hasTransform());
console.log(apply(4, undefined), apply(4, (y) => y + 1));
console.log(described(undefined), described((y) => y));
