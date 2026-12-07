// Asserting a named interface shape to an intersection shape (`card as Card & { programOnly?: boolean }`)
// must construct a dynamic view over the target shape instead of attempting a nominal class cast.
interface Card {
  id: string;
  title: string;
}

function isProgramOnly(cardOrId: Card | string | null | undefined): boolean {
  if (!cardOrId) return false;
  if (typeof cardOrId === 'string') return cardOrId === 'p1';
  if ((cardOrId as Card & { programOnly?: boolean }).programOnly === true) {
    return true;
  }
  return cardOrId.id === 'p2';
}

const regular: Card = { id: 'r1', title: 'Regular' };
const extra: Card & { programOnly?: boolean } = { id: 'r2', title: 'Prog', programOnly: true };
console.log(isProgramOnly(regular));
console.log(isProgramOnly(extra));
console.log(isProgramOnly('p1'));
console.log(isProgramOnly(null));
