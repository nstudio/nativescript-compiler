// Corpus 03: Immutable state store with discriminated action unions, memoized selectors, and async effects (NgRx/Redux pattern).
interface TodoItem {
  id: number;
  title: string;
  done: boolean;
}

interface AppState {
  items: TodoItem[];
  filter: 'all' | 'open' | 'done';
  selectedId: number | null;
}

type Action =
  | { type: 'add'; id: number; title: string }
  | { type: 'toggle'; id: number }
  | { type: 'filter'; filter: 'all' | 'open' | 'done' }
  | { type: 'select'; id: number | null };

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'add':
      return { ...state, items: [...state.items, { id: action.id, title: action.title, done: false }] };
    case 'toggle':
      return {
        ...state,
        items: state.items.map((it) => (it.id === action.id ? { ...it, done: !it.done } : it)),
      };
    case 'filter':
      return { ...state, filter: action.filter };
    case 'select':
      return { ...state, selectedId: action.id };
  }
}

function createMemoSelector<S, A, B, R>(
  s1: (s: S) => A,
  s2: (s: S) => B,
  project: (a: A, b: B) => R,
): (s: S) => R {
  let hasCache = false;
  let lastA: A | undefined;
  let lastB: B | undefined;
  let lastR: R | undefined;
  return (state: S): R => {
    const a = s1(state);
    const b = s2(state);
    if (hasCache && a === lastA && b === lastB) return lastR as R;
    lastA = a;
    lastB = b;
    lastR = project(a, b);
    hasCache = true;
    return lastR;
  };
}

let computes = 0;
const selectVisible = createMemoSelector(
  (s: AppState) => s.items,
  (s: AppState) => s.filter,
  (items, filter) => {
    computes++;
    if (filter === 'open') return items.filter((i) => !i.done);
    if (filter === 'done') return items.filter((i) => i.done);
    return items;
  },
);

async function run() {
  let state: AppState = { items: [], filter: 'all', selectedId: null };
  const dispatch = (a: Action) => {
    state = reducer(state, a);
  };
  dispatch({ type: 'add', id: 1, title: 'compile' });
  dispatch({ type: 'add', id: 2, title: 'verify' });
  dispatch({ type: 'toggle', id: 1 });
  console.log('all', selectVisible(state).map((x) => `${x.id}:${x.done}`).join(','), 'computes=' + computes);
  // Selecting an item must not recompute visible list selector.
  dispatch({ type: 'select', id: 2 });
  console.log('cached', selectVisible(state).length, 'computes=' + computes);
  await Promise.resolve();
  dispatch({ type: 'filter', filter: 'open' });
  console.log('open', selectVisible(state).map((x) => x.title).join(','), 'computes=' + computes);
}

run();
