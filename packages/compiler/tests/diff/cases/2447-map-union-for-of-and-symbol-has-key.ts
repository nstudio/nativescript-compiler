// Issue #89: for..of over Map | Array / Set | Array unions (e.g. `overrides ?? []`).
// Issues #85 & #86: symbol `in` checks, getOwnPropertySymbols on inheritance chains, and prototype cache invalidation.
class StyleHolder {
  private _overrides?: Map<string, string>;
  private _tags?: Set<string>;
  constructor(overrides?: Map<string, string>, tags?: Set<string>) {
    this._overrides = overrides;
    this._tags = tags;
  }
  collect(): string {
    const out: string[] = [];
    const overrides = this._overrides;
    for (const [k, v] of overrides ?? []) out.push(`${k}=${v}`);
    const tags = this._tags;
    for (const t of tags ?? []) out.push(`#${t}`);
    return out.join(',') || 'empty';
  }
}

console.log('empty:', new StyleHolder().collect());
console.log(
  'filled:',
  new StyleHolder(
    new Map([
      ['a', '1'],
      ['b', '2'],
    ]),
    new Set(['x', 'y']),
  ).collect(),
);

// Symbol-keyed class members across an inheritance chain + prototype accessor read/write/invalidation.
const s1 = Symbol('s1');
const s2 = Symbol('s2');
const s3 = Symbol('s3');
const s4 = Symbol('s4');
const sMissing = Symbol('missing');

class BaseSym {
  [s1] = 'one';
  [s2] = 'two';
  [s3]() {
    return 'three';
  }
}
class SubSym extends BaseSym {
  [s4] = 'four';
}

const sub = new SubSym();
console.log(
  'sym-in:',
  s1 in sub,
  s2 in sub,
  s3 in sub,
  s4 in sub,
  sMissing in sub,
  Object.getOwnPropertySymbols(sub).map((s) => s.description).join(','),
);

class ProtoTarget {
  _v = 10;
}
Object.defineProperty(ProtoTarget.prototype, 'val', {
  get(this: ProtoTarget) {
    return this._v;
  },
  set(this: ProtoTarget, next: number) {
    this._v = next * 2;
  },
  configurable: true,
});
const pt = new ProtoTarget() as any;
console.log('proto-1:', pt.val, 'val' in pt, 'later' in pt);
pt.val = 7;
console.log('proto-2:', pt.val);
// Mutating prototype after cached misses must invalidate the per-class prototype cache.
Object.defineProperty(ProtoTarget.prototype, 'later', {
  get(this: ProtoTarget) {
    return this._v + 1;
  },
  configurable: true,
});
console.log('proto-3:', 'later' in pt, pt.later);
delete (ProtoTarget.prototype as any).later;
console.log('proto-4:', 'later' in pt);
