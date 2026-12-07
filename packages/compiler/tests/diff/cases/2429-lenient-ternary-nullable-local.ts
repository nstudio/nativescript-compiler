// @lenient-both
// In lenient/plugin code without strictNullChecks, a local initialized from a ternary
// whose branches may be null/undefined must stay nullable rather than throwing jsObjectRequired.
class BoxColor {
  hex: string;
  constructor(hex: string) {
    this.hex = hex;
  }
  getSelf(): BoxColor {
    return this;
  }
}

class TabHost {
  selectedColor: BoxColor;
  unselectedColor: BoxColor;

  pick(selected: boolean, fallback: BoxColor): string {
    const color = selected ? this.selectedColor : this.unselectedColor || fallback;
    if (color) {
      return color.hex;
    }
    return 'none';
  }

  pickQueue(flag: boolean, items: string[]): number {
    const queue = flag ? items : null;
    if (flag && queue) {
      return queue.length;
    }
    return -1;
  }

  chainedNullish(a: BoxColor, b: BoxColor): any {
    const ctx = a || b;
    return ctx?.getSelf?.() ?? ctx ?? null;
  }
}

const h = new TabHost();
console.log(h.pick(true, null));
console.log(h.pick(false, null));
console.log(h.pick(false, new BoxColor('#00aa88')));
console.log(h.pickQueue(false, ['a']));
console.log(h.pickQueue(true, ['a', 'b']));
console.log(Boolean(h.chainedNullish(null, null)));
console.log(h.chainedNullish(null, new BoxColor('#ff0000'))?.hex);
