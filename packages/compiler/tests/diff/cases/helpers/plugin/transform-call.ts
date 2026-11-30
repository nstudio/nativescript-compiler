// A plugin calling a transform its options may leave out through `?.`, keeping the result undefined when there is none.
export type Transform = (y: number) => number;

export class Mapper {
  transform?: Transform;
  constructor(transform?: Transform) {
    this.transform = transform;
  }
  mapped(v: number) {
    const p = this.transform;
    return p?.(v);
  }
  shown(v: number): string {
    return String(this.transform?.(v));
  }
  orNone(v: number): string {
    const out = this.transform?.(v) ?? 'none';
    return `${out}`;
  }
}

export function through(p: Transform | undefined, v: number): number | undefined {
  return p?.(v);
}

export function tested(p: Transform, v: number): boolean {
  const out = p?.(v);
  return out === undefined;
}
