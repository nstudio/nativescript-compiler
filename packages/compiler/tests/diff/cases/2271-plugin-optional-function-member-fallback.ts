// @plugin-both
// A plugin reading an optional function member of a config interface with a fallback (`config.transform ??
// compile(config.expression)`), as @nstudio/ncharts' axis formatters do: the fallback runs while the member is unset.
import { Formatter, formatterFor, formatAll } from './helpers/plugin/transform-formatter.ts';

const plain = formatterFor({});
const byExpression = formatterFor({ expression: 'double' });
const byFunction = formatterFor({ transform: (y) => y + 0.5 });
console.log(plain.format(3.25), byExpression.format(3.25), byFunction.format(3.25));
console.log(formatAll([{}, { expression: 'double' }, { transform: (y: number) => -y }], 1.5).join(' '));
console.log(new Formatter(undefined, 'double').format(2), new Formatter((y) => y * 10).format(2));
