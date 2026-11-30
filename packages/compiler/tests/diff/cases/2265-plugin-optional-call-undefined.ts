// @plugin
// @swift ledger:undefinedResultsWidened
// A plugin's call of a transform function through `?.` where none is given: undefined, not a number.
import { Mapper, through, tested } from './helpers/plugin/transform-call.ts';

const none = new Mapper();
const half = new Mapper((y) => y / 2);
console.log(none.mapped(4), half.mapped(4), none.shown(4), half.shown(4), none.orNone(4), half.orNone(4));
console.log(through(undefined, 3), through((y) => y + 1, 3), tested(undefined, 1), tested((y) => y, 1));
