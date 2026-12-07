// Type-guard `.filter((x): x is Shape => ...)` and `.find((x): x is Shape => ...)` on untyped arrays
// (`Object.values(record)`, `JSON.parse(...)`) must read each matched element through `fromAny` / `jsView`
// instead of unchecked casting or `as?` dropping plain JSObjects.

interface Entry {
	id: string;
	name: string;
	active?: boolean;
}

const raw: Record<string, any> = JSON.parse(
	'{"a":{"id":"a","name":"Alpha","active":true},"b":{"id":"","name":"Skip"},"c":{"id":"c","name":"Gamma"}}',
);

const matched = Object.values(raw)
	.filter((item): item is Entry => !!item?.id)
	.map((item) => `${item.id}:${item.name}:${Boolean(item.active)}`);

console.log(matched.join(','));

const found = Object.values(raw).find((item): item is Entry => item?.id === 'c');
console.log(found ? `${found.id}:${found.name}` : 'none');

const missing = Object.values(raw).find((item): item is Entry => item?.id === 'z');
console.log(missing ? missing.id : 'none');
