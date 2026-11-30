// @app-lenient
// @cli-program
// A non-strict app's optional function option, as a chart axis's value transform: omitted, given, or compiled from its
// source; held by a constructor, passed on untyped, called through `?.`, and given undefined where a function is typed.
type ValueTransform = (y: number) => number;

function compileTransform(src?: string): ValueTransform | undefined {
  if (!src) return undefined;
  const scale = Number(src);
  if (Number.isNaN(scale)) return undefined;
  return (y: number) => y * scale;
}

function describe(value: any): string {
  return typeof value;
}

class ValueFormatter {
  private transform?: ValueTransform;
  private readonly kind: string;

  constructor(pattern?: string, transform?: ValueTransform, expression?: string) {
    this.transform = transform ?? compileTransform(expression);
    this.kind = describe(transform);
  }

  format(value: number): string {
    const p = this.transform;
    const out = p?.(value);
    return out === undefined ? `${value} (${this.kind})` : `${out} (${this.kind})`;
  }
}

class Axis {
  constructor(readonly transform?: ValueTransform) {}
  label(value: number): string {
    return String(this.transform?.(value));
  }
}

class Held {
  private transform: ValueTransform;
  readonly kind: string;
  constructor(transform?: ValueTransform) {
    this.transform = transform;
    this.kind = describe(this.transform);
  }
  given(): any {
    return this.transform;
  }
}

function apply(value: number, transform: ValueTransform): number | undefined {
  return transform?.(value);
}

const none: ValueTransform = undefined;
let later: ValueTransform = undefined;
later = (y) => y - 1;
console.log(new ValueFormatter().format(5), new ValueFormatter('%', (y) => y * 2).format(5), new ValueFormatter(undefined, undefined, '3').format(5));
console.log(new Axis().label(2), new Axis((y) => y * 4).label(2));
console.log(new Held().kind, new Held((y) => y).kind, new Held().given() === undefined);
console.log(apply(4, undefined), apply(4, none), apply(4, later), none === undefined);
