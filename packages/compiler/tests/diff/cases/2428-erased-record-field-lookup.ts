// Reading a typed value out of a generic interface's record field whose element type was erased to `Any?`.
interface RecordItem {
  id: string;
  label: string;
}

interface Dict<T> {
  [id: string]: T | undefined;
}

interface EntityBox<T> {
  ids: string[];
  entities: Dict<T>;
}

interface ItemState extends EntityBox<RecordItem> {
  current?: RecordItem | null;
}

function findLabel(state: ItemState, id: string): string {
  const existing: RecordItem | undefined = state.entities[id];
  if (!existing) return 'missing';
  return existing.label;
}

const st: ItemState = {
  ids: ['a'],
  entities: { a: { id: 'a', label: 'Alpha' } },
  current: null,
};
console.log(findLabel(st, 'a'));
console.log(findLabel(st, 'b'));
