export interface AxisConfig {
  transform?: (y: number) => number;
  expression?: string;
}

export function compileTransform(src?: string): ((y: number) => number) | undefined {
  if (!src) return undefined;
  return src === 'double' ? (y) => y * 2 : undefined;
}

export class Formatter {
  private _transform?: (y: number) => number;

  constructor(transform?: (y: number) => number, expression?: string) {
    this._transform = transform ?? compileTransform(expression);
  }

  format(value: number): string {
    const v = this._transform ? this._transform(value) : value;
    return v.toFixed(2);
  }
}

export function formatterFor(config: AxisConfig): Formatter {
  const transform = config.transform ?? compileTransform(config.expression);
  return new Formatter(transform);
}

export function formatAll(configs: AxisConfig[], value: number): string[] {
  return configs.map((c) => {
    const t = c.transform ?? compileTransform(c.expression);
    return t ? t(value).toFixed(2) : 'raw ' + value;
  });
}
