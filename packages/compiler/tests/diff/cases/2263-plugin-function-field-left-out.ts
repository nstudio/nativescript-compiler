// @plugin-both
// A plugin's constructor storing a function option the caller may leave out in a field typed to hold a function, and
// passing the field on untyped: left out, it is undefined throughout.
import { AxisFormatter } from './helpers/plugin/axis-transform.ts';

const plain = new AxisFormatter();
const scaled = new AxisFormatter((y) => y * 3);
console.log(plain.label(2), scaled.label(2));
console.log(plain.given() === undefined, typeof scaled.given());
