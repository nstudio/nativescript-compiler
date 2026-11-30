// Script's null passed where a Java reference goes, translated to Kotlin: Java's null, which a cast of the untyped
// null (`jsNull`) to the parameter's type is not.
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

const SOURCE = `export class Holder {
	private _view!: android.widget.TextView;
	dispose() {
		this._view.setOnClickListener(null as any);
		this._view.setCompoundDrawables(null as any, (null as any), null as any, null as any);
	}
}
`;

function translate(lenient: boolean): string {
	const dir = mkdtempSync(join(tmpdir(), 'ns-java-null-'));
	try {
		const file = join(dir, 'app.ts');
		writeFileSync(file, SOURCE);
		const { checker, program, files } = createProgram([file], new Map(), 'android', modulesDir, undefined, [], {}, {}, () => undefined, lenient);
		const translator = new Translator(checker, new Map(), files, {
			appModule: 'org.example.app',
			lenient,
			native: (t) => new AndroidNativeAPI(t, androidClassPath(null)),
		});
		return translateKotlinModules(translator, program, [file])
			.map((m) => m.code)
			.join('\n');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

for (const lenient of [false, true]) {
	test(`null passed to a Java reference parameter is Java's null (${lenient ? 'lenient' : 'strict'})`, { skip }, () => {
		const code = translate(lenient);
		assert.match(code, /\.setOnClickListener\(null\)/, code);
		assert.match(code, /\.setCompoundDrawables\(null, null, null, null\)/, code);
		assert.doesNotMatch(code, /jsNull as android\./, code);
	});
}
