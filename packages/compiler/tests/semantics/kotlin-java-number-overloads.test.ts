// The Java overload a JavaScript number takes, translated to Kotlin: a double unless the number is whole wherever it
// runs (an integer literal, a count, a bitwise or rounded result, a Java integer, a counter), as JavaScript holds it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProgram } from '../../src/program/program.ts';
import { Translator } from '../../src/kotlin/translator.ts';
import { translateKotlinModules } from '../../src/kotlin/app-modules.ts';
import { AndroidNativeAPI } from '../../src/kotlin/native/api.ts';
import { androidClassPath } from '../../src/kotlin/native/classpath.ts';

const modulesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules');
const skip = !existsSync(join(modulesDir, '@nativescript/types-android')) ? 'needs the suite modules (npm ci --prefix tests)' : false;

const SOURCE = `export function suffixed(value: number, digits: number[]): string {
	const df = new java.text.DecimalFormat('0.00');
	const scaled = value / 1000;
	const parts: string[] = [];
	parts.push(df.format(value));
	parts.push(df.format(scaled));
	parts.push(df.format(3));
	parts.push(df.format(2.5));
	parts.push(df.format(digits.length));
	parts.push(df.format(Math.round(value)));
	parts.push(df.format(value | 0));
	parts.push(df.format(df.getMaximumFractionDigits()));
	for (let i = 0; i < digits.length; i++) parts.push(df.format(i));
	const whole = digits.length * 2;
	parts.push(df.format(whole));
	return parts.join(',');
}

class Tint {
	private _argb: number;
	constructor(argb: number) {
		this._argb = argb;
	}
	get a(): number {
		return (this._argb >> 24) & 0xff;
	}
	get r(): number {
		return (this._argb >> 16) & 0xff;
	}
	get half(): number {
		return this.r / 2;
	}
}

let counter = 0;
class Host {
	readonly id: number;
	constructor() {
		this.id = counter++;
	}
}

function start(intent: android.content.Intent, id: number): void {
	intent.putExtra('id', id);
}

function scaled(intent: android.content.Intent, v: number): void {
	intent.putExtra('v', v);
}

export function extras(intent: android.content.Intent, tint: Tint, given: number): void {
	start(intent, new Host().id);
	scaled(intent, given);
	[1.5].forEach((v) => scaled(intent, v));
	const alpha = Math.round(tint.a * 0.3);
	intent.putExtra('argb', android.graphics.Color.argb(alpha, tint.r, tint.r, tint.r));
	intent.putExtra('half', tint.half);
}

export function colors(r: number, g: number, b: number): number[] {
	return [android.graphics.Color.rgb(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)), android.graphics.Color.rgb(255, 0, 0), android.graphics.Color.rgb(r, g, b)];
}
`;

test('a JavaScript number takes the double overload unless it is provably whole', { skip }, () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-number-overloads-'));
	try {
		const file = join(dir, 'app.ts');
		writeFileSync(file, SOURCE);
		const { checker, program, files } = createProgram([file], new Map(), 'android', modulesDir);
		const translator = new Translator(checker, new Map(), files, {
			appModule: 'org.example.app',
			native: (t) => new AndroidNativeAPI(t, androidClassPath(null)),
		});
		const code = translateKotlinModules(translator, program, [file])
			.map((m) => m.code)
			.join('\n');
		const calls = [...code.matchAll(/df\.format\(([^\n]*)\)\)$/gm)].map((m) => m[1]);
		assert.deepEqual(
			calls,
			[
				'value',
				'scaled',
				'3L',
				'2.5',
				'digits.length.toLong()',
				'jsRound(value).toLong()',
				'jsBitOr(value, 0.0).toLong()',
				'df.getMaximumFractionDigits().toLong()',
				'i.toLong()',
				'whole.toLong()',
			],
			code,
		);
		assert.match(code, /Color\.rgb\(jsRound\(r \* 255\.0\)\.toLong\(\)\.toInt\(\), /, `whole numbers take rgb(int, int, int)\n${code}`);
		assert.match(code, /Color\.rgb\(255, 0, 0\)/, `integer literals take rgb(int, int, int)\n${code}`);
		assert.match(code, /Color\.rgb\(r\.toFloat\(\), g\.toFloat\(\), b\.toFloat\(\)\)/, `numbers that may have a fraction take rgb(float, float, float)\n${code}`);
		assert.match(code, /intent\.putExtra\("id", id\.toLong\(\)\.toInt\(\)\)/, `a private function's parameter every call gives a whole number (a counter's field) takes int\n${code}`);
		assert.match(code, /intent\.putExtra\("v", v\)/, `a parameter of a function also passed as a value takes double\n${code}`);
		assert.match(code, /Color\.argb\(alpha\.toLong\(\)\.toInt\(\), tint\.r\.toLong\(\)\.toInt\(\)/, `getters returning bitwise results take int\n${code}`);
		assert.match(code, /intent\.putExtra\("half", tint\.half\)/, `a getter dividing takes double\n${code}`);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
