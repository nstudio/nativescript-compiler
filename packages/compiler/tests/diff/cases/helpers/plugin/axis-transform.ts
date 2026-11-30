// A chart plugin's axis holding a transform function its options may leave out, in a field typed to hold one.
export type Transform = (y: number) => number;

function kindOf(value: any): string {
  return typeof value;
}

export class AxisFormatter {
  private transform: Transform;
  private readonly kind: string;

  constructor(transform?: Transform) {
    this.transform = transform;
    this.kind = kindOf(this.transform);
  }

  label(value: number): string {
    return this.transform ? `${this.transform(value)} ${this.kind}` : `${value} ${this.kind}`;
  }

  given(): any {
    return this.transform;
  }
}
