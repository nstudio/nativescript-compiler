// Async base method overridden by a non-async method returning a Promise, nested throwing closures, and optional calls.
class BaseLoader {
  async load(fail: boolean): Promise<string> {
    if (fail) throw new Error('base fail');
    return 'base-ok';
  }
}

class SyncLoader extends BaseLoader {
  override load(fail: boolean): Promise<string> {
    if (fail) throw new Error('sync fail');
    return Promise.resolve('sync-ok');
  }
}

function makeRunner(prefix: string): () => string {
  // Nested closure throws, outer factory itself does not.
  return () => {
    if (!prefix) throw new Error('empty');
    return prefix.toUpperCase();
  };
}

function callOptional(fn?: (n: number) => number): number {
  const res = fn?.(5);
  return res ?? -1;
}

async function main() {
  const loaders: BaseLoader[] = [new BaseLoader(), new SyncLoader()];
  for (const l of loaders) {
    console.log(await l.load(false));
    try {
      await l.load(true);
    } catch (e: any) {
      console.log('caught:', e.message);
    }
  }
  const good = makeRunner('hi');
  const bad = makeRunner('');
  console.log(good());
  try {
    bad();
  } catch (e: any) {
    console.log('runner:', e.message);
  }
  console.log(callOptional((n) => n * 3), callOptional(undefined));
}

main();
