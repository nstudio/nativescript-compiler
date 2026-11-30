// @app-lenient
// @cli-program
// A local holding one of two functions through `??`, one a function value its declaration narrowed and the other a
// call's result typed by an alias whose functions may give undefined; called after a check, and as a field so assigned.
type Transform = (y: number) => number;

const table = new Map<string, number>([['k2', 7]]);
function lookup(key: string): number {
  return table.get(key);
}
function compile(src?: string): Transform | undefined {
  if (!src) return undefined;
  const fn = (y: number): number => lookup(src + y);
  return fn;
}

class Formatter {
  private transform?: Transform;
  constructor(expression?: string, transform?: Transform) {
    this.transform = transform ?? compile(expression);
  }
  format(value: number): number {
    return this.transform ? this.transform(value) : value;
  }
}

function preferred(): string {
  const timesTen: Transform | undefined = (y: number) => y * 10;
  const chosen = timesTen ?? compile('k');
  const ok = chosen !== undefined && chosen(2) === 20;
  return String(ok) + ' ' + chosen(3);
}

function maybePreferred(given: boolean): string {
  const maybe: Transform | undefined = given ? (y: number) => y * 10 : undefined;
  const chosen = maybe ?? compile('k');
  return String(chosen(2)) + ' ' + String(chosen(3));
}

function compiled(): string {
  const none: Transform | undefined = undefined;
  const chosen = none ?? compile('k');
  return chosen ? String(chosen(2)) + ' ' + String(chosen(3)) : 'none';
}

function apply(value: number, expression?: string, transform?: Transform): number {
  const p = transform ?? compile(expression);
  return p ? p(value) : value;
}

const timesTwo = (y: number) => y * 2;
console.log(preferred());
console.log(maybePreferred(true), maybePreferred(false));
console.log(compiled());
console.log(apply(2, 'k'), apply(2, 'k', timesTwo), apply(2));
console.log(new Formatter('k').format(2), new Formatter('k', timesTwo).format(2), new Formatter().format(2));
