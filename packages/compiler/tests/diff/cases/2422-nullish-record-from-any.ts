// Assigning an untyped JSON object / array / shape into a JSNullish<T> slot (`Record<string, number> | null`,
// `number[] | null`, `{ a: number } | null`) converts the present value instead of rejecting plain JSObject with TypeError.
interface Box {
  a: number;
  label: string;
}

class Holder {
  counts: Record<string, number> | null = null;
  nums: number[] | null = null;
  box: Box | null = null;

  load(resp: any) {
    this.counts = resp.typeCounts ?? this.counts;
    this.nums = resp.nums ?? this.nums;
    this.box = resp.box ?? this.box;
  }
}

const h = new Holder();
const payload: any = JSON.parse('{"typeCounts":{"ACT":3,"TIP":7},"nums":[1,2,3],"box":{"a":42,"label":"ok"}}');
h.load(payload);
console.log(h.counts ? `${h.counts['ACT']}:${h.counts['TIP']}` : 'none');
console.log(h.nums ? h.nums.join(',') : 'none');
console.log(h.box ? `${h.box.a}:${h.box.label}` : 'none');

const empty: any = JSON.parse('{"typeCounts":null,"nums":null,"box":null}');
h.load(empty);
console.log(h.counts ? `${h.counts['ACT']}:${h.counts['TIP']}` : 'none');

const fresh = new Holder();
fresh.load(empty);
console.log(fresh.counts === null, fresh.nums === null, fresh.box === null);
fresh.load(payload);
console.log(fresh.counts ? fresh.counts['TIP'] : -1);
