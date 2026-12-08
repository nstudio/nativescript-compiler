/**
 * Bundler compile-time definitions (webpack DefinePlugin or Vite `config.define`) as source text by the expression
 * they replace: a string is code, primitives are serialized to JSON, `undefined` becomes `"undefined"`, and plain
 * objects expand recursively as `name.key`.
 */
export function collectDefines(entries: Record<string, unknown>, out: Record<string, string> = {}): Record<string, string> {
	const add = (prefix: string, value: unknown) => {
		// A name defined as a global (`process: 'global.process'`) reads the same in a compiled release, where a textual
		// replacement would also hit locals of that name.
		if (typeof value === 'string' && /^(global|globalThis|window|self)\.[\w$]+$/.test(value.trim())) return;
		if (typeof value === 'string') out[prefix] = value;
		else if (typeof value === 'number' || typeof value === 'boolean' || value === null) out[prefix] = JSON.stringify(value);
		else if (value === undefined) out[prefix] = 'undefined';
		else if (typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype) {
			for (const [k, v] of Object.entries(value)) add(`${prefix}.${k}`, v);
		}
	};
	for (const [k, v] of Object.entries(entries)) if (/^[\w$.]+$/.test(k)) add(k, v);
	return out;
}
