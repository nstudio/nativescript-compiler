// Kotlin compiler diagnostics in a compiled Android project, in terms of the
// app's source. Kotlin has no #sourceLocation, so an error points into a
// generated .kt file; the project's source-lines.json (written beside the
// Gradle project) says which TypeScript statement each Kotlin line began in.
//   e: file:///…/Home.kt:14:9 Unresolved reference 'x'.
// becomes
//   e: /app/src/home.ts:7: Unresolved reference 'x'. (Home.kt:14:9)
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

type Table = { package: string; files: Record<string, [number, string, number][]> };

/** `log` with each `e:`/`w:` line in a generated Kotlin file given its TypeScript line; other lines unchanged. */
export function mapKotlinDiagnostics(log: string, project: string): string {
	const file = join(project, 'source-lines.json');
	if (!existsSync(file)) return log;
	const table: Table = JSON.parse(readFileSync(file, 'utf8'));
	const norm = (p: string) => p.replace(/^file:\/\/\/?(?=[A-Za-z]:\/|\/)/, (m) => (m.endsWith('/') && !/^[A-Za-z]:/.test(p.slice(m.length)) ? '/' : '')).replace(/^file:\/\//, '').replace(/\\/g, '/');
	const roots = [norm(resolve(project))];
	try {
		const real = norm(realpathSync(project));
		if (!roots.includes(real)) roots.push(real);
	} catch {}
	return log.replace(/^([ew]): (?:file:\/\/(?:\/(?=[A-Za-z]:))?)?([^\r\n:]*?([^/\\\s]+\.kt)):(\d+):(\d+) (.*)$/gm, (whole, level: string, rawPath: string, name: string, line: string, column: string, message: string) => {
		const path = norm(rawPath);
		const pathCmp = process.platform === 'win32' ? path.toLowerCase() : path;
		if (!roots.some((r) => pathCmp.startsWith((process.platform === 'win32' ? r.toLowerCase() : r) + '/'))) return whole;
		let at: [number, string, number] | undefined;
		for (const r of table.files[name] ?? []) {
			if (r[0] > +line) break;
			at = r;
		}
		return at?.[1] ? `${level}: ${at[1]}:${at[2]}: ${message} (${name}:${line}:${column})` : whole;
	});
}
