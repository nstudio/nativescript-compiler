// Regression tests for:
// 1. A void block-body arrow passed to an `any` callback slot must return undefined,
//    never leaking its last statement's expression value (e.g. new Observable(o => { p.then(...); })).
// 2. `(cond ? arr[1] : arr[0]) || null` / `?? null` on an empty object array must evaluate to null
//    without force-unwrapping missing array elements on either Swift or Kotlin.
function invoke(cb: any): any {
  return cb(1);
}
function sideEffect(): { tag: string } {
  return { tag: 'leaked' };
}
const r1 = invoke((x: any) => {
  if (x > 0) {
    sideEffect();
  } else {
    sideEffect();
  }
});
console.log('void-block-to-any:', typeof r1, r1 === undefined);

interface Video { id: string }
const videos: Video[] = [];
function pick(flag: boolean): Video | null {
  const v = (flag ? videos[1] : videos[0]) || null;
  return v;
}
function pickNullish(flag: boolean): Video | null {
  return (flag ? videos[1] : videos[0]) ?? null;
}
console.log('empty-pick:', pick(true), pick(false), pickNullish(true), pickNullish(false));
videos.push({ id: 'a' });
console.log('one-pick:', pick(true), pick(false)?.id, pickNullish(true), pickNullish(false)?.id);
videos.push({ id: 'b' });
console.log('two-pick:', pick(true)?.id, pick(false)?.id);
