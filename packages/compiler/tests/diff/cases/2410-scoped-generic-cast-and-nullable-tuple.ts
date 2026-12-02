// Scoped type-parameter casts outside generic functions, nullable tuples into untyped/typed-array slots,
// and optional-chain locals read inside truthiness guards.
function identityBox<T>(items: T[]): T[] {
  return items;
}

function makeValidator<T>(...values: T[]): (v: unknown) => boolean {
  return (v) => values.includes(v as T);
}

const checkDir = makeValidator<'horizontal' | 'vertical'>('horizontal', 'vertical');

type Rgb = [number, number, number];
function writeColor(buf: Float32Array, color: Rgb | null, offset: number): void {
  if (color) {
    buf.set(color, offset);
  }
}

function maybeWriteUntyped(color: Rgb | null): unknown {
  return color;
}

interface SizeBox {
  width: number;
  height: number;
}
function getRoot(flag: boolean): { getSize(): SizeBox } | null {
  return flag ? { getSize: () => ({ width: 320, height: 640 }) } : null;
}

const sz = getRoot(true)?.getSize();
const area = sz && sz.width > 0 ? sz.width * sz.height : -1;

const buf = new Float32Array(4);
const c: Rgb = [0.25, 0.5, 0.75];
writeColor(buf, c, 1);
writeColor(buf, null, 0);

console.log(identityBox([1, 2]).join(','), checkDir('horizontal'), checkDir('other'));
console.log(buf[0], buf[1], buf[2], buf[3]);
console.log(Array.isArray(maybeWriteUntyped(c)), maybeWriteUntyped(null) === null, area);
