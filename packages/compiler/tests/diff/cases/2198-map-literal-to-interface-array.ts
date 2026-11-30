// An array mapped to object literals of no declared type, placed where an interface's array goes: a field of a literal,
// a variable, an argument, a return; its elements read as that interface.
interface Point {
  x: number;
  y: number;
}

interface Series {
  values: Point[];
}

function sumY(values: Point[]): number {
  let sum = 0;
  for (const pt of values) sum += pt.y;
  return sum;
}

function render(series: Series): number {
  let sum = 0;
  for (const pt of series.values) sum += pt.y;
  return sum;
}

function viaField(inputs: Array<{ y: number }>): number {
  const series: Series = { values: inputs.map((item, index) => ({ x: index, y: item.y })) };
  return render(series);
}

function viaVariable(inputs: Array<{ y: number }>): number {
  const values: Point[] = inputs.map((item, index) => ({ x: index, y: item.y * 2 }));
  values.push({ x: 9, y: 100 });
  return sumY(values) + values[1].x;
}

function viaArgument(inputs: Array<{ y: number }>): number {
  return sumY(inputs.map((item) => ({ x: 0, y: item.y + 1 })));
}

function viaReturn(inputs: Array<{ y: number }>): Point[] {
  return inputs.map((item, index) => ({ x: index * 10, y: item.y }));
}

const inputs = [{ y: 1 }, { y: 2 }, { y: 3 }];
console.log(viaField(inputs), viaVariable(inputs), viaArgument(inputs));
const returned = viaReturn(inputs);
console.log(returned.map((p) => `${p.x}:${p.y}`).join(' '), JSON.stringify(returned[2]), sumY(returned));
const series: Series = { values: inputs.map((item) => ({ y: item.y, x: -item.y })) };
console.log(JSON.stringify(series), Object.keys(series.values[0]).join(','));
