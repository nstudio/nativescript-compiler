// @lenient-both
// `assignToOptions = []` (inferred `never[]`) populated dynamically, then `.find(...)` + optional member read.
class Picker {
  options = [];
  selectedId = '2';

  load(items: any[]) {
    this.options = items;
  }

  get selectedName(): string {
    const found = this.options?.find((item: any) => item.id == this.selectedId);
    return found?.name || 'Fallback';
  }
}

const p = new Picker();
console.log(p.selectedName);
p.load([{ id: '1', name: 'One' }, { id: '2', name: 'Two' }]);
console.log(p.selectedName);
