// A plugin's views whose property setters are methods under symbols made at run time (core's `prop.setNative`), an
// override calling its base's through `super[key]?.(value)`.
export class Property {
  setNative = Symbol('setNative');
  constructor(public name: string) {}
}
export const visibilityProperty = new Property('visibility');
export const colorProperty = new Property('color');

function kind(value: any): string {
  return typeof value;
}

export class Base {
  log: string[] = [];
  tag = 'base';
  [visibilityProperty.setNative](value) {
    this.log.push(`base visibility ${value} on ${this.tag}`);
  }
}

export class Middle extends Base {
  [visibilityProperty.setNative](value) {
    // @ts-ignore
    super[visibilityProperty.setNative]?.(value);
    this.log.push(`middle visibility ${value}`);
  }
}

export class Leaf extends Middle {
  tag = 'leaf';
  [visibilityProperty.setNative](value) {
    // @ts-ignore
    super[visibilityProperty.setNative]?.(value);
    this.log.push(`leaf visibility ${value}`);
  }
  [colorProperty.setNative](value) {
    // @ts-ignore
    super[colorProperty.setNative]?.(value);
    this.log.push(`leaf color ${value}`);
  }
  baseSetter() {
    // @ts-ignore
    return kind(super[visibilityProperty.setNative]);
  }
}
