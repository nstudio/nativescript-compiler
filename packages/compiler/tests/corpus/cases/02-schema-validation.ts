// Corpus 02: Schema validation & JSON decoding (Zod-style composable validators, optional/default/transform, discriminated results).
type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string };

interface Schema<T> {
  parse(input: unknown): ParseResult<T>;
}

class StringSchema implements Schema<string> {
  constructor(private readonly minLen = 0) {}
  parse(input: unknown): ParseResult<string> {
    if (typeof input !== 'string') return { ok: false, error: `expected string, got ${typeof input}` };
    if (input.length < this.minLen) return { ok: false, error: `min length ${this.minLen}` };
    return { ok: true, data: input };
  }
}

class NumberSchema implements Schema<number> {
  constructor(private readonly min = -Infinity) {}
  parse(input: unknown): ParseResult<number> {
    if (typeof input !== 'number' || Number.isNaN(input)) return { ok: false, error: 'expected number' };
    if (input < this.min) return { ok: false, error: `min ${this.min}` };
    return { ok: true, data: input };
  }
}

class ArraySchema<T> implements Schema<T[]> {
  constructor(private readonly item: Schema<T>) {}
  parse(input: unknown): ParseResult<T[]> {
    if (!Array.isArray(input)) return { ok: false, error: 'expected array' };
    const out: T[] = [];
    for (let i = 0; i < input.length; i++) {
      const r = this.item.parse(input[i]);
      if (!r.ok) return { ok: false, error: `[${i}]: ${r.error}` };
      out.push(r.data);
    }
    return { ok: true, data: out };
  }
}

class DefaultSchema<T> implements Schema<T> {
  constructor(private readonly inner: Schema<T>, private readonly fallback: T) {}
  parse(input: unknown): ParseResult<T> {
    if (input === undefined) return { ok: true, data: this.fallback };
    return this.inner.parse(input);
  }
}

interface UserPayload {
  name: string;
  age: number;
  tags: string[];
  role: string;
}

const nameSchema = new StringSchema(2);
const ageSchema = new NumberSchema(0);
const tagsSchema = new ArraySchema(new StringSchema(1));
const roleSchema = new DefaultSchema(new StringSchema(1), 'member');

function parseUser(raw: unknown): ParseResult<UserPayload> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, error: 'expected object' };
  const obj = raw as Record<string, unknown>;
  const name = nameSchema.parse(obj['name']);
  if (!name.ok) return { ok: false, error: `name: ${name.error}` };
  const age = ageSchema.parse(obj['age']);
  if (!age.ok) return { ok: false, error: `age: ${age.error}` };
  const tags = tagsSchema.parse(obj['tags']);
  if (!tags.ok) return { ok: false, error: `tags: ${tags.error}` };
  const role = roleSchema.parse(obj['role']);
  if (!role.ok) return { ok: false, error: `role: ${role.error}` };
  return { ok: true, data: { name: name.data, age: age.data, tags: tags.data, role: role.data } };
}

for (const payload of [
  '{"name":"Ada","age":36,"tags":["math","code"]}',
  '{"name":"A","age":10,"tags":[]}',
  '{"name":"Grace","age":40,"tags":["ok",99]}',
  '{"name":"Linus","age":54,"tags":["kernel"],"role":"admin"}',
]) {
  const res = parseUser(JSON.parse(payload));
  if (res.ok) console.log('OK', res.data.name, res.data.age, res.data.role, res.data.tags.join('|'));
  else console.log('ERR', res.error);
}
