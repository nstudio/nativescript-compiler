// @app-lenient
// @cli-program
// A non-strict app's function values given with a fallback (`t ?? compile(e)`) to fields, locals and object members
// typed inline, as @nstudio/ncharts' formatters keep their value transform: the fallback where the function is unset,
// a compiled function here giving what a lookup may leave undefined.
type Transform = (y: number) => number;

const table = new Map<string, number>([['k2', 7], ['k3', 9]]);
function lookup(key: string): number {
  return table.get(key);
}
function compile(src?: string): Transform | undefined {
  if (!src) return undefined;
  const fn = (y: number): number => lookup(src + y);
  return fn;
}

class Formatter {
  private _transform?: (y: number) => number;

  constructor(transform?: Transform, expression?: string) {
    this._transform = transform ?? compile(expression);
  }

  format(value: number): string {
    const t: (y: number) => number = this._transform ?? ((y) => y);
    return String(t(value));
  }

  reset(next?: (y: number) => number): void {
    this._transform = next;
    this._transform = this._transform ?? compile('k');
  }
}

const timesTwo = (y: number) => y * 2;

class Holder {
  fn: (y: number) => number;
  opt?: (y: number) => number;
  constructor(a?: (y: number) => number, e?: string) {
    this.fn = a ?? compile(e);
    this.opt = timesTwo ?? compile(e);
    this.opt = compile(e);
  }
}

function local(e?: string): number {
  const f: (y: number) => number = timesTwo ?? compile(e);
  let g = timesTwo;
  g = compile(e) ?? timesTwo;
  const o: { t: (y: number) => number } = { t: timesTwo ?? compile(e) };
  return f(2) + g(2) + o.t(2);
}

const h = new Holder((y) => y * 3, 'k');
const h2 = new Holder(undefined, 'k');
console.log(h.fn(2), h2.fn(2), h.opt(3), local('k'), local());

const plain = new Formatter();
const byExpression = new Formatter(undefined, 'k');
const byFunction = new Formatter((y) => y + 0.5);
console.log(plain.format(2), '|', byExpression.format(2), '|', byExpression.format(3), '|', byFunction.format(2));
plain.reset();
byFunction.reset((y) => -y);
console.log(plain.format(3), '|', byFunction.format(1));
