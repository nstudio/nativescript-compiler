// Calling a `this`-free method directly on a class prototype object (`Cls.prototype`) without an instance receiver.
interface Item {
	id?: string;
	slug?: string;
}

class Helper {
	prefix = 'unused';
	keyOf(item: Item): string {
		if (item.id) return item.id;
		return item.slug ?? 'none';
	}
	prefixed(item: Item): string {
		return this.prefix + ':' + this.keyOf(item);
	}
}

const proto: any = Helper.prototype;
console.log(proto.keyOf({ id: 'a1' }));
console.log(proto.keyOf({ slug: 's2' }));
console.log(proto.keyOf({}));
const h = new Helper();
console.log(proto.prefixed.call(h, { id: 'b3' }));
