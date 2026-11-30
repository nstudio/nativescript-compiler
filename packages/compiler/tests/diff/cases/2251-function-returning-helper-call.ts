// @app-lenient
// @cli-program
// Functions taking a function that may be missing and returning one, called directly; the result called once tested,
// including one whose function values may give undefined.
type Transform = (y: number) => number;

function compile(src?: string): Transform | undefined {
  if (!src) return undefined;
  const k = parseFloat(src);
  return (y: number) => y * k;
}

function resolve(transform?: Transform, expression?: string): Transform | undefined {
  if (typeof transform === 'function') return transform;
  return compile(expression);
}

function first(t: Transform | undefined, e: string | undefined): Transform | undefined {
  return t ?? compile(e);
}

function pick(f: Transform | undefined, g: () => Transform | undefined): Transform | undefined {
  return f ?? g();
}

function applyIf(e: string, t?: Transform): number {
  return t ? t(1) : 0;
}

type Lookup = (y: number) => number;
const table = new Map<string, number>([['k2', 7]]);
function lookup(key: string): number {
  return table.get(key);
}
function compileLookup(src?: string): Lookup | undefined {
  if (!src) return undefined;
  const fn = (y: number): number => lookup(src + y);
  return fn;
}
function show(v: number, e?: string, t?: Lookup): string {
  const p = t ?? compileLookup(e);
  return p ? String(p(v)) + ' ' + (p(v) + 1) + ` ${p(v)}` : 'none';
}

const timesTen = (y: number) => y * 10;
const preferred = resolve(timesTen, '3');
console.log(preferred ? preferred(2) : 'none');
const compiled = resolve(undefined, '3');
if (compiled) console.log(compiled(2));
console.log(resolve(undefined, undefined) === undefined);
const f = first(undefined, '4');
console.log(f ? f(5) : 'none');
const p = pick(undefined, () => timesTen);
if (p) console.log(p(1));
console.log(pick(undefined, () => undefined) === undefined);
console.log(applyIf('x', timesTen), applyIf('x'));
console.log(show(2, 'k'), show(3, 'k'), show(2, 'x', timesTen), show(2));
