// A default parameter initialized from an untyped or record lookup (`oldMode: Mode = this.modes[side]`) may evaluate
// to undefined at runtime; it must remain falsy/undefined rather than becoming the truthy string "undefined".
type Mode = 'slide' | 'under';

class Panel {
  modes: any = {};
  mounted: string[] = [];

  onSideModeChanged(side: string, mode: Mode, oldMode: Mode = this.modes[side]): string {
    if ((oldMode && oldMode === mode) || (oldMode && oldMode !== 'under' && mode !== 'under')) {
      return 'skipped';
    }
    this.mounted.push(side);
    return `mounted:${side}`;
  }
}

const p = new Panel();
console.log(p.onSideModeChanged('left', p.modes['left']));
console.log(p.onSideModeChanged('right', p.modes['right']));
p.modes['left'] = 'slide';
console.log(p.onSideModeChanged('left', 'slide'));
console.log(p.onSideModeChanged('left', 'under', 'slide'));
console.log(p.mounted.join(','));

interface Bar {
  grid: string;
  changes: Record<number, string>;
}
const bar = (grid: string, changes: Record<number, string> = {}): Bar => ({ grid, changes });
console.log(bar('P').grid, Object.keys(bar('P').changes).length, bar('P', { 0: 'Am' }).changes[0]);
