// A declared function with default parameters assigned as a function value (e.g. a static property)
// must invoke its default when callers omit the optional argument or pass undefined instead of force-unwrapping nil/null.
function makeBuffer(length: number, useInts = false): string {
  return `${length}:${useInts ? 'int' : 'float'}`;
}

function makeSlice(length: number, useInts = false, scale = 10): string {
  return `${length}:${useInts ? 'int' : 'float'}:${scale}`;
}

class BufferUtils {
  static create = makeBuffer;
  static slice = makeSlice;
}

const fn: (n: number, useInts?: boolean) => string = makeBuffer;

function overloaded(fn: (x: number) => number, state: number): number;
function overloaded(arg: any, state: any): number {
  return typeof arg === 'function' ? arg(state) : Number(arg) + Number(state);
}

function runOp(op: (arg: any, state: any) => number, arg: any, state: any): number {
  return op(arg, state);
}

console.log(BufferUtils.create(2));
console.log(BufferUtils.create(2, undefined));
console.log(BufferUtils.create(2, true));
console.log(BufferUtils.create(4, false));
console.log(fn(3));
console.log(fn(3, true));
console.log(BufferUtils.slice(5));
console.log(BufferUtils.slice(5, true));
console.log(BufferUtils.slice(5, undefined, 25));
console.log(BufferUtils.slice(5, true, 30));
console.log(runOp(overloaded, (n: number) => n * 3, 7));
console.log(runOp(overloaded, 4, 7));
