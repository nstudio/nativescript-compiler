// `instanceof Function` walks the prototype chain to Function.prototype across functions, methods, classes, and non-functions.
const fn: any = function (a: number, b: number) {
	return a + b;
};
const arrow: any = (x: number) => x * 2;
const p: any = Promise.resolve(3);
class Base {}
class Sub extends Base {}
const protoSub: any = Object.create(Function.prototype);
const nullProtoFn: any = function () {};
Object.setPrototypeOf(nullProtoFn, null);

console.log('fn', fn instanceof Function);
console.log('arrow', arrow instanceof Function);
console.log('then', p.then instanceof Function);
console.log('catch', p.catch instanceof Function);
console.log('Base', (Base as any) instanceof Function);
console.log('Sub', (Sub as any) instanceof Function);
console.log('Base.proto', Object.getPrototypeOf(Base.prototype) === Object.prototype);
console.log('Sub.proto', Object.getPrototypeOf(Sub.prototype) === Base.prototype);
console.log('null.proto', Object.getPrototypeOf(Object.create(null)) === null);
console.log('protoSub', protoSub instanceof Function);
console.log('nullProtoFn', nullProtoFn instanceof Function);
console.log('Function', (Function as any) instanceof Function);
console.log('Function.prototype', (Function.prototype as any) instanceof Function);
console.log('plain', ({} as any) instanceof Function);
console.log('array', ([] as any) instanceof Function);
console.log('num', (42 as any) instanceof Function);
console.log('str', ('hi' as any) instanceof Function);
console.log('null', (null as any) instanceof Function);
console.log('undef', (undefined as any) instanceof Function);

fn[0] = 11;
fn[1] = 9;
const everyResult = Array.prototype.every.call(fn, (_val: any, _idx: any, obj: any) => obj instanceof Function);
console.log('every', everyResult);
