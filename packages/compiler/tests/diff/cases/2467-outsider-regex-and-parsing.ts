// Outsider TypeScript torture test 1: regex lexing, matchAll, named groups, split with captures, replacer callbacks, sticky tokenizer.
function lexNumbers(s: string): number[] {
	return (s.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
}
console.log('lexNumbers', JSON.stringify(lexNumbers('x=-12.5, y=42, z=0')), JSON.stringify(lexNumbers('none')));

const kvMatches = [...'a=1; b=hello; c=99'.matchAll(/(?<key>\w+)=(?<val>[^;]+)/g)].map((m) => `${m.groups?.key}:${m.groups?.val}`);
console.log('matchAll', JSON.stringify(kvMatches));

const splitCaps = 'one,two;three:four'.split(/([,;:]+)/);
console.log('splitCaps', JSON.stringify(splitCaps));

const camel = 'border-top-left-radius'.replace(/-([a-z])/g, (_m, ch: string) => ch.toUpperCase());
console.log('camel', camel);

const dollar = 'a+b+c'.replaceAll('+', '$$$&');
console.log('dollar', dollar);

interface Token {
	kind: 'num' | 'id' | 'op';
	text: string;
}
function tokenize(src: string): Token[] {
	const out: Token[] = [];
	const re = /\s*(?:(\d+)|([a-zA-Z_]\w*)|([+\-*/()]))/y;
	let pos = 0;
	while (pos < src.length) {
		re.lastIndex = pos;
		const m = re.exec(src);
		if (!m) break;
		pos = re.lastIndex;
		if (m[1] !== undefined) out.push({ kind: 'num', text: m[1] });
		else if (m[2] !== undefined) out.push({ kind: 'id', text: m[2] });
		else if (m[3] !== undefined) out.push({ kind: 'op', text: m[3] });
	}
	return out;
}
console.log('tokens', JSON.stringify(tokenize('foo + 12 * (bar - 3)')));

const dynRe = new RegExp(`\\b(${['cat', 'dog'].join('|')})\\b`, 'gi');
console.log('dynRe', JSON.stringify('The Cat and the DOG and caterpillar'.match(dynRe) ?? []));
