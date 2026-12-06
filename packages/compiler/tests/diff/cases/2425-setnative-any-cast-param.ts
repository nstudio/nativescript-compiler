// @lenient-both
// A lenient `[prop.setNative](value: T)` method whose body casts `value` to `any` (`(<any>value).ios`)
// without accessing typed members of `T` directly must accept wrapper objects passed at runtime
// instead of downcasting them to `T` and dropping them to nil/null.
class NativeHandle {
  tag = 'native';
}

class SourceWrapper {
  constructor(public ios: string) {}
}

const sourceProp = { setNative: Symbol('source.setNative') };

class Player {
  loaded: string | null = null;
  [sourceProp.setNative](value: NativeHandle) {
    this.loaded = value ? (<any>value).ios : null;
  }
}

const p = new Player();
(p as any)[sourceProp.setNative](new SourceWrapper('video://demo'));
console.log(p.loaded);
(p as any)[sourceProp.setNative](null);
console.log(p.loaded);
