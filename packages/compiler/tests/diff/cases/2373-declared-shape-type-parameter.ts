// A function's type parameter bound to a declared interface or type-literal alias (`V extends Named`): its members read,
// written and updated by name, its values kept in arrays and handed back as the caller's own.
interface Named {
  name: string;
  hits: number;
}

type Ranked = { rank: number };

class Player implements Named {
  hits = 0;
  constructor(public name: string) {}
  title(): string {
    return `${this.name}#${this.hits}`;
  }
}

function hit<V extends Named>(v: V, by: number): V {
  v.hits += by;
  v.hits++;
  v.name = v.name.toUpperCase();
  return v;
}

function best<V extends Ranked>(items: V[]): V | undefined {
  let top: V | undefined;
  for (const it of items) if (!top || it.rank > top.rank) top = it;
  return top;
}

function names<V extends Named>(items: V[]): string {
  return items.map((v) => `${v.name}:${v.hits}`).join(',');
}

const p = new Player('pat');
const same = hit(p, 2);
console.log(same === p, same.title(), hit({ name: 'lit', hits: 1 }, 1).hits);
console.log(names([p, { name: 'x', hits: 0 }]));
const ranks = [{ rank: 1, id: 'a' }, { rank: 3, id: 'b' }, { rank: 2, id: 'c' }];
console.log(best(ranks)?.id, best(ranks) === ranks[1], best([] as Ranked[]) === undefined);
