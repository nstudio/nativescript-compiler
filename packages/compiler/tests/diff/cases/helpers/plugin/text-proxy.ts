const native_ = Symbol('native');
const proxied_ = Symbol('proxied');

export class NativeText {
  data = '';
  writes = 0;
}

export function adopt(node: any, text: string): NativeText {
  if (node[native_]) {
    node[native_].data = text;
    install(node);
    return node[native_];
  }
  const made = new NativeText();
  made.data = text;
  node[native_] = made;
  install(node);
  return made;
}

export function nativeOf(node: any): NativeText | undefined {
  return node[native_];
}

function install(node: any) {
  if (!node || node[proxied_]) return;
  let proto = Object.getPrototypeOf(node);
  let desc: PropertyDescriptor | undefined;
  while (proto && !desc) {
    desc = Object.getOwnPropertyDescriptor(proto, 'data');
    proto = Object.getPrototypeOf(proto);
  }
  if (!desc || !desc.set) return;
  node[proxied_] = true;
  Object.defineProperty(node, 'data', {
    configurable: true,
    enumerable: false,
    get() {
      return desc.get ? desc.get.call(this) : undefined;
    },
    set(value: any) {
      desc.set.call(this, value);
      const target = this[native_];
      if (target) {
        target.data = value == null ? '' : `${value}`;
        target.writes++;
      }
    },
  });
}
