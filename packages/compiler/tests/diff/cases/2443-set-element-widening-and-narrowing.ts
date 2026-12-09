// Converting between untyped Set<any> and typed Set<string> (including optional slots and logical OR) matches Node.
function collect(opts?: { keys?: Set<string> }): string {
  if (!opts?.keys) return 'none';
  return [...opts.keys].sort().join(',');
}

const raw: any[] = [{ k: 'b' }, { k: 'a' }, { k: 'b' }];
const maybeSet = raw.length ? new Set(raw.map((x) => x.k)) : null;
console.log(collect({ keys: maybeSet || undefined }));

const emptySet: Set<any> | null = null;
console.log(collect({ keys: emptySet || undefined }));

const typed = new Set<string>(['x', 'y']);
const widened: Set<any> | undefined = typed || undefined;
console.log(widened ? [...widened].sort().join(':') : 'empty');

const sparse: (string | null | undefined)[] = ['p', null, 'q', undefined];
const filtered = new Set(sparse.filter((x): x is string => !!x));
console.log([...filtered].sort().join('/'));
