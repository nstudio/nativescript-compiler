// Closures passed to `super(...)` that capture `this` (e.g. `super(() => this.x)` or callbacks in an options bag)
// lower through a late-bound reference assigned right after `super(...)` returns, matching JavaScript on Swift and Kotlin.
class Base {
  fn: () => string;
  constructor(fn: () => string) {
    this.fn = fn;
  }
  invoke(): string {
    return this.fn();
  }
}

class Child extends Base {
  label = 'ready';
  count: number;
  constructor(prefix: string, count = 3) {
    super(() => `${prefix}:${this.label}:${this.count}`);
    this.count = count;
  }
}

class PreSuperChild extends Base {
  suffix = '!';
  constructor(raw: string) {
    const cleaned = raw.trim().toUpperCase();
    super(() => `${cleaned}${this.suffix}`);
  }
}

interface Hooks {
  getTag: () => string;
}

class OptionsBase {
  constructor(readonly hooks: Hooks) {}
}

class OptionsChild extends OptionsBase {
  tag = 'opt-ok';
  constructor() {
    super({ getTag: () => this.tag });
  }
}

const c1 = new Child('go');
const c2 = new Child('run', 7);
const c3 = new PreSuperChild('  hi  ');
const c4 = new OptionsChild();
console.log(c1.invoke(), c2.invoke(), c3.invoke(), c4.hooks.getTag());
c1.label = 'updated';
console.log(c1.invoke());
