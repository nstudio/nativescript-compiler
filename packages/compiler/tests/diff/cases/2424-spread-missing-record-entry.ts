// Spreading an unset indexed record/array entry (`{ ...viewed[childId][id], ...state }`)
// must treat the missing entry as empty instead of force-unwrapping nil/null.
interface ItemState {
  isComplete?: boolean;
  isSaved?: boolean;
  isLike?: boolean;
}

const viewed: { [child: string]: { [id: string]: ItemState } } = {};

function update(childId: string, id: string, state: ItemState) {
  if (!viewed[childId]) {
    viewed[childId] = {};
  }
  viewed[childId][id] = {
    ...viewed[childId][id],
    ...state,
  };
}

update('c1', 'r1', { isComplete: true });
console.log(JSON.stringify(viewed['c1']['r1']));
update('c1', 'r1', { isSaved: true });
console.log(JSON.stringify(viewed['c1']['r1']));
update('c1', 'r2', { isLike: false });
console.log(JSON.stringify(viewed['c1']['r2']));
