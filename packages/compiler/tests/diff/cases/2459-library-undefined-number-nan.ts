// @lenient-both
// Library mode (core's Animation.createAnimationSet): passing an untyped object's
// missing property (undefined) to a `number` parameter must produce NaN, not 0,
// matching Swift's jsConvertedNumber and JavaScript's Number(undefined) === NaN
// (whereas null converts to 0).
function repeatCount(iterations: number): number {
  return iterations === Number.POSITIVE_INFINITY ? -1 : iterations - 1;
}
function run(opts: any): string {
  const r = repeatCount(opts.iterations);
  return `${Number.isNaN(r)}:${r}`;
}
console.log(run({}));
console.log(run({ iterations: undefined }));
console.log(run({ iterations: null }));
console.log(run({ iterations: 1 }));
console.log(run({ iterations: 3 }));
console.log(run({ iterations: Number.POSITIVE_INFINITY }));
