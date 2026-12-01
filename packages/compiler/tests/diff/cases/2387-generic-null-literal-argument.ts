// A literal null or undefined as the only argument for a type parameter whose parameter keeps null apart from undefined
// (`x: T | null | undefined`, compared strictly or returned as it is): the call binds the type parameter to its type
// argument, or to any value where it has none.
function hold<T>(x: T | null | undefined): T | null | undefined {
  return x;
}
function strictNull<T>(x: T | null | undefined): boolean {
  return x === null;
}
function describe<T>(x: T | null | undefined): string {
  return x === null ? 'null' : x === undefined ? 'undefined' : `value ${String(x)}`;
}

class Keeper {
  keep<T>(x: T | null | undefined): T | null | undefined {
    return x;
  }
}

console.log(hold<string>(null), hold<string>(undefined), hold('a'), hold(null), hold(undefined));
console.log(strictNull<string>(null), strictNull<number>(undefined), strictNull('a'), strictNull(null));
console.log(describe<string>(null), describe<boolean>(undefined), describe(3), describe(null));
const k = new Keeper();
console.log(k.keep<string>(null), k.keep<number>(undefined), k.keep(2), k.keep(null));
