// Swift as kit generation writes it from core (lenient, library mode, not strict): an optional callback passed on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator } from '../../src/swift/translator.ts';
import { collectProperties } from '../../src/program/properties.ts';

function kitSwift(code: string): string {
	const fileName = '/kit-case.ts';
	const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: false, useDefineForClassFields: false, experimentalDecorators: true };
	const host = ts.createCompilerHost(options);
	const getSourceFile = host.getSourceFile.bind(host);
	const fileExists = host.fileExists.bind(host);
	const readFile = host.readFile.bind(host);
	host.getSourceFile = (name, lang) => (name === fileName ? ts.createSourceFile(name, code, lang, true) : getSourceFile(name, lang));
	host.fileExists = (name) => name === fileName || fileExists(name);
	host.readFile = (name) => (name === fileName ? code : readFile(name));
	const program = ts.createProgram([fileName], options, host);
	const sf = program.getSourceFile(fileName)!;
	const checker = program.getTypeChecker();
	const library = { identities: new Set<string>(), counterpart: () => null, moduleName: (f: string) => (f.endsWith('.d.ts') ? null : 'Module_kit_case') };
	const translator = new Translator(checker, new Map(), [sf], { lenient: true, library, pluginFiles: [fileName], properties: collectProperties(checker, [sf]) });
	return translator.module(sf).code;
}

test("an optional callback parameter given to another optional or defaulted parameter stays optional (Observable.off's removeEventListener)", () => {
	const swift = kitSwift(`
		export interface EventData { eventName: string; object: any }
		export class Obs {
			off(eventName: string, callback?: (data: EventData) => void, thisArg?: any): void {
				this.removeEventListener(eventName, callback, thisArg);
			}
			removeEventListener(eventName: string, callback?: (data: EventData) => void, thisArg?: any): void {
				if (!eventName) throw new Error('no event');
			}
			later(callback?: (data: EventData) => void): void {
				this.withDefault(callback);
			}
			withDefault(callback: (data: EventData) => void = null): void {
				if (!callback) throw new Error('no callback');
			}
		}
	`);
	const off = /func off\([^\n]*\n([^\n]*)\n/.exec(swift)?.[1] ?? '';
	const later = /func later\([^\n]*\n([^\n]*)\n/.exec(swift)?.[1] ?? '';
	assert.match(off, /self\.removeEventListener\(eventName, FunctionCell_EventDataOpt_to_Void\.implicit\(callback\), thisArg\)/, swift);
	assert.match(later, /self\.withDefault\(FunctionCell_EventDataOpt_to_Void\.implicit\(callback\)\)/, swift);
	assert.doesNotMatch(off + later, /jsObjectRequired|\)!/);
});
