// An object literal in a conditional where an index-signature record goes (a validator's `{ required: true } | null`
// result): returned, assigned, and given by a function value typed as a function returning the record.
type Errors = { [key: string]: any };
type Check = (value: unknown) => Errors | null;
interface Field {
  value: unknown;
}

function required(field: Field): Errors | null {
  return field.value === null || field.value === '' ? { required: true } : null;
}

function min(limit: number): (field: Field) => Errors | null {
  return (field: Field) => {
    const v = Number(field.value);
    return isNaN(v) || v >= limit ? null : { min: { min: limit, actual: v } };
  };
}

class NoSpaces {
  validate(field: Field): Errors | null {
    return typeof field.value === 'string' && field.value.includes(' ') ? { 'spaces': true } : null;
  }
}

const odd: Check = (value) => (typeof value === 'number' && value % 2 === 1 ? { odd: true } : null);

function parity(n: number): Errors | null {
  const result: Errors | null = n % 2 === 0 ? null : { odd: true };
  return result;
}

const show = (e: Errors | null) => (e === null ? 'null' : JSON.stringify(e));
console.log(show(required({ value: '' })), show(required({ value: 'x' })));
console.log(show(min(3)({ value: 2 })), show(min(3)({ value: 5 })));
console.log(show(odd(3)), show(odd(4)), show(odd('3')));
console.log(show(parity(3)), show(parity(4)));
console.log(show(new NoSpaces().validate({ value: 'a b' })), show(new NoSpaces().validate({ value: 'ab' })));
const checks: Check[] = [odd, (v) => (v === 7 ? { seven: true } : null)];
console.log(checks.map((c) => show(c(7))).join(' '));
