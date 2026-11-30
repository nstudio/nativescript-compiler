// A method called on a union of interfaces whose members return different types: the result is any member's, a
// promise resolving to any member's element type.
interface Context {
  id: string;
}

interface ToggleField {
  kind: 'toggle';
  read: (ctx: Context) => Promise<boolean>;
  peek: (ctx: Context) => boolean;
}

interface NumberField {
  kind: 'number';
  read: (ctx: Context) => Promise<number>;
  peek: (ctx: Context) => number;
}

interface TextField {
  kind: 'text';
  read: (ctx: Context) => Promise<string>;
  peek: (ctx: Context) => string;
}

type Field = ToggleField | NumberField | TextField;
type FieldValue = boolean | number | string;

function readField(field: Field, ctx: Context): Promise<FieldValue> {
  return field.read(ctx);
}

function peekField(field: Field, ctx: Context): FieldValue {
  return field.peek(ctx);
}

const ctx: Context = { id: 'c' };
const fields: Field[] = [
  { kind: 'toggle', read: async () => true, peek: () => false },
  { kind: 'number', read: async (c) => c.id.length + 41, peek: () => 0 },
  { kind: 'text', read: async (c) => `v-${c.id}`, peek: (c) => c.id },
];

async function main(): Promise<void> {
  for (const field of fields) {
    const value = await readField(field, ctx);
    const peeked = peekField(field, ctx);
    console.log(field.kind, typeof value, String(value), typeof peeked, String(peeked));
  }
  const direct = await fields[1].read(ctx);
  console.log('direct', typeof direct, direct);
}

main();
