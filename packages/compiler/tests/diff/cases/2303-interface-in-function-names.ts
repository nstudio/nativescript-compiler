// Object types functions declare under one name: two functions' of different shapes, one named as a module-level class,
// and one named as a type Swift and Kotlin have already.
class Entry {
  constructor(public title: string) {}
}

function first(): string {
  interface Pending {
    id: number;
  }
  const p: Pending = { id: 1 };
  return `${p.id}`;
}

function second(): string {
  interface Pending {
    label: string;
    done?: boolean;
  }
  const items: Pending[] = [{ label: 'a' }, { label: 'b', done: true }];
  return items.map((x) => `${x.label}${x.done ? '+' : ''}`).join(',');
}

function third(): string {
  interface Entry {
    key: string;
  }
  const e: Entry = { key: 'k' };
  return e.key;
}

function fourth(): string {
  type Result = { ok: boolean; value?: number };
  const r: Result = { ok: true, value: 4 };
  return JSON.stringify(r);
}

const tag = (n: number) => {
  interface Tagged {
    n: number;
    text: string;
  }
  const t: Tagged = { n, text: `#${n}` };
  return t.text;
};

console.log(first(), second(), third(), fourth(), tag(7), new Entry('t').title);
