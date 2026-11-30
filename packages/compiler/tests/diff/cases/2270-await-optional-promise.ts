// Awaiting what a handler typed `Promise<T> | void` gives: a promise is awaited, undefined resolves to undefined one
// tick later, as JavaScript's await does with a value that is not a promise.
type Handler = (dir: string) => Promise<void> | void;
type Counter = (n: number) => Promise<number> | undefined;

class Pager {
  log: string[] = [];
  constructor(private readonly onPage: Handler, private readonly count: Counter) {}

  async page(dir: string): Promise<void> {
    try {
      await this.onPage(dir);
    } finally {
      this.log.push('paged ' + dir);
    }
  }

  async total(n: number): Promise<string> {
    const v = await this.count(n);
    return v === undefined ? 'none' : 'got ' + v;
  }
}

async function main() {
  const order: string[] = [];
  const p = new Pager(
    (dir) => {
      order.push('handler ' + dir);
      if (dir === 'next') return new Promise<void>((resolve) => setTimeout(() => { order.push('resolved'); resolve(); }, 0));
    },
    (n) => (n > 0 ? Promise.resolve(n * 2) : undefined),
  );
  const tick = Promise.resolve().then(() => order.push('tick'));
  await p.page('prev');
  await tick;
  await p.page('next');
  console.log(order.join(', '));
  console.log(p.log.join(', '));
  console.log(await p.total(3), await p.total(0));
}
main();
