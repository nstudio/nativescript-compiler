// @plugin
// @swift ledger:modeCasesOneBackend
// A plugin passing an object of a sibling class where a parameter takes another class of their common base, as
// TypeScript allows structurally: the function reads only what that base declares.
import { BarChart, LineChart } from './helpers/plugin/charting-detector.ts';

const line = new LineChart('line');
const bar = new BarChart('bars');
line.attach();
bar.attach();
console.log(line.detector.label, bar.detector.label);
line.detector.onPage('next');
bar.detector.onPage('prev');
