// A parameter typed as one of two arrays of functions of different arity, asserted to each, called directly and through an untyped value.
type Selector = (state: any) => any;
type SelectorWithProps = (state: any, props: any) => any;
function stateFn(state: any, selectors: Selector[] | SelectorWithProps[], props: any): any[] {
  if (props === undefined) return (<Selector[]>selectors).map((fn) => fn(state));
  return (<SelectorWithProps[]>selectors).map((fn) => fn(state, props));
}
console.log(stateFn(2, [(s: number) => s * 2, (s: number) => s + 1], undefined).join());
console.log(stateFn(2, [(s: number, p: number) => s * p], 5).join());
const options: any = { stateFn };
console.log(options.stateFn(3, [(s: number) => s * 2, (s: number) => `${s}!`], undefined).join());
console.log(options.stateFn(3, [(s: number, p: number) => s - p], 1).join());
