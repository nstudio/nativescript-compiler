// A chart plugin's value formatter taking an optional transform function, or its source compiled to one.
export type ValueTransform = (y: number) => number;

export function compileTransform(src?: string): ValueTransform | undefined {
  if (!src) return undefined;
  const scale = Number(src);
  if (Number.isNaN(scale)) return undefined;
  return (y: number) => y * scale;
}

export class ValueFormatter {
  private transform?: ValueTransform;
  readonly options: any;

  constructor(pattern?: string, transform?: ValueTransform, expression?: string) {
    this.transform = transform ?? compileTransform(expression);
    this.options = { pattern, transform };
  }

  format(value: number): string {
    const t = this.transform;
    if (!t) return `${value}`;
    return `${t(value)}${this.options.pattern ?? ''}`;
  }

  hasTransform(): boolean {
    return typeof this.options.transform === 'function';
  }
}

export function apply(value: number, transform: ValueTransform): string {
  return transform ? `${transform(value)}` : 'none';
}

export function described(transform: ValueTransform): string {
  const given: ValueTransform = transform;
  const none: ValueTransform = undefined;
  return `${given === undefined} ${none === undefined}`;
}
