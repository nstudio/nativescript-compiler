// A value of a function's type parameter bound to a primitive given where the primitive goes: a typed variable, an
// assignment, a parameter, a return, an assertion, a library call's argument and an array literal's element. Where
// the type parameter itself goes (`ident`'s return) it is the caller's value.
function take(s: string): number {
  return s.length;
}

function flows<V extends string>(v: V): string {
  const s: string = v;
  let w = 'x';
  w = v;
  return [s, w, take(v), `${v}!`, v + '?', v === 'hi', (v as string).charAt(1)].join(',');
}

function back<V extends string>(v: V): string {
  return v;
}

function ident<V extends string>(v: V): V {
  return v;
}

function sum<N extends number>(a: N, b: N): number {
  const c: number = a;
  return c + b - Math.max(a, b);
}

function scaled<N extends number>(n: N, by: number): string {
  const xs = [n, n * by];
  return xs.join('/');
}

function flag<B extends boolean>(b: B): string {
  const c: boolean = b;
  return String(c) + (b === true);
}

console.log(flows('hi'), back('b'), ident('i').length, sum(2, 5), scaled(1.5, 2), flag(true), flag(false));
