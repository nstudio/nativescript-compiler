// A destructured function defaulting to one of another function type, called through a non-null assertion.
interface Config {
  each?: number;
  with?: (info: { seen: number }) => number;
}
function defaultFactory(info: { seen: number }): string {
  return `timeout after ${info.seen}`;
}
function make(config: number | Config): () => unknown {
  const { each, with: _with = defaultFactory } = (typeof config === 'number' ? { each: config } : config) as Config;
  return () => _with!({ seen: each ?? 0 });
}
console.log(make(3)());
console.log(make({ each: 2, with: (i) => i.seen * 10 })());
