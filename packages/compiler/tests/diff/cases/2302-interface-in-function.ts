// Object types declared inside a function: an interface held nullable and asserted, an alias of a type literal, and a
// method's interface.
function first(): number {
  interface Pending {
    id: number;
    name: string;
  }
  let pending: Pending | null = null;
  const set = () => {
    pending = { id: 1, name: 'a' };
  };
  set();
  const p = pending as Pending | null;
  return p ? p.id : 0;
}

function second(): string {
  type Row = { label: string; count?: number };
  const rows: Row[] = [{ label: 'x' }, { label: 'y', count: 2 }];
  return rows.map((r) => `${r.label}:${r.count ?? '-'}`).join(',');
}

class Box {
  describe(): string {
    interface Entry {
      key: string;
      value: number;
    }
    const entries: Entry[] = [{ key: 'k', value: 3 }];
    return JSON.stringify(entries);
  }
}

console.log(first(), second(), new Box().describe());
