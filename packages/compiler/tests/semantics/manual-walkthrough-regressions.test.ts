import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { translateModules as translateSwiftModules, addInterfaces as addSwiftInterfaces } from '../../src/swift/app-modules.ts';
import { Translator as KotlinTranslator } from '../../src/kotlin/translator.ts';
import { translateKotlinModules, addKotlinInterfaces } from '../../src/kotlin/app-modules.ts';
import type { TranslatorHooks } from '../../src/api/adapter-api.ts';

function createInMemoryProgram(source: string, strictNullChecks: boolean): { program: ts.Program; file: string } {
	const file = '/app/main.ts';
	const opts: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		strict: strictNullChecks,
		strictNullChecks,
		noEmit: true,
	};
	const host = ts.createCompilerHost(opts);
	const orig = host.getSourceFile.bind(host);
	host.getSourceFile = (name, lang) => (name === file ? ts.createSourceFile(name, source, lang, true) : orig(name, lang));
	host.fileExists = (f) => f === file || ts.sys.fileExists(f);
	host.readFile = (f) => (f === file ? source : ts.sys.readFile(f));
	return { program: ts.createProgram([file], opts, host), file };
}

test('lenientApp local initialized from JSNullish<T> field stays optional without .present(...) on Swift and Kotlin', () => {
	const source = `
export interface HubSelection {
	communityStringId: string;
	channelStringId?: string;
}

export class CommunityHubService {
	private _pendingHubSelection: HubSelection = null;

	openInHub(selection: HubSelection): void {
		this._pendingHubSelection = selection;
	}

	takePendingHubSelection(): HubSelection {
		const selection = this._pendingHubSelection;
		this._pendingHubSelection = null;
		return selection;
	}
}
`;
	const { program, file } = createInMemoryProgram(source, false);
	const files = program.getSourceFiles();

	const sw = new SwiftTranslator(program.getTypeChecker(), new Map(), files, { lenientApp: true, errors: [] });
	const swMods = translateSwiftModules(sw, program, [file]);
	addSwiftInterfaces(sw, swMods);
	const swiftCode = [...swMods.map((m) => m.code), sw.shapesCode()].join('\n');
	assert.match(swiftCode, /let selection: HubSelection\? = .*self\._pendingHubSelection\.optional/, `Swift must bind selection optional:\n${swiftCode}`);
	assert.doesNotMatch(swiftCode, /_pendingHubSelection\.present\("_pendingHubSelection"\)/, `Swift must not unwrap nullish field with .present():\n${swiftCode}`);

	const kt = new KotlinTranslator(program.getTypeChecker(), new Map(), files, { lenientApp: true, appModule: 'org.example.app', errors: [] });
	const ktMods = translateKotlinModules(kt, program, [file]);
	addKotlinInterfaces(kt, ktMods);
	const kotlinCode = [...ktMods.map((m) => m.code), kt.shapesCode()].join('\n');
	assert.match(kotlinCode, /val selection: HubSelection\? =[\s\S]*this\._pendingHubSelection\.optional/, `Kotlin must bind selection nullable:\n${kotlinCode}`);
	assert.doesNotMatch(kotlinCode, /_pendingHubSelection\.present\("_pendingHubSelection"\)/, `Kotlin must not unwrap nullish field with .present():\n${kotlinCode}`);
});

test('Swift service class with a dropped structurally matched protocol emits JSDynamic and exposes protocol methods', () => {
	const source = `
export interface PostEmbed {
	isVideo: boolean;
	url: string;
}

export interface PostMediaSource {
	postImageUrl(post: any): string;
	postEmbeds(post: any, width?: number): { isVideo?: boolean }[];
}

export class HubService {
	postImageUrl(post: any): string {
		return post ? String(post) : '';
	}
	postEmbeds(_post: any, _viewportWidth = 0): PostEmbed[] {
		return [];
	}
}

export function buildCard(post: any, media: PostMediaSource): string {
	return media.postImageUrl(post);
}

export function run(hub: HubService): string {
	return buildCard('p', hub);
}
`;
	const { program, file } = createInMemoryProgram(source, true);
	const files = program.getSourceFiles();
	const serviceHooks: TranslatorHooks<SwiftTranslator> = {
		classRole: (cls) => (cls.name?.text === 'HubService' ? 'service' : undefined),
		serviceClass: (_t, _cls, name) => `final class ${name}: JSInjectableType {}`,
	};
	const sw = new SwiftTranslator(program.getTypeChecker(), new Map(), files, { hooks: serviceHooks, errors: [] });
	const swMods = translateSwiftModules(sw, program, [file]);
	addSwiftInterfaces(sw, swMods);
	const swiftCode = [...swMods.map((m) => m.code), sw.shapesCode()].join('\n');
	assert.match(swiftCode, /final class HubService: JSDynamic/, `HubService must conform to JSDynamic when structurally wrapped for PostMediaSource:\n${swiftCode}`);
	assert.match(swiftCode, /case "postImageUrl":/, `HubService must expose postImageUrl in jsKey:\n${swiftCode}`);
	assert.match(swiftCode, /case "postEmbeds":/, `HubService must expose postEmbeds in jsKey:\n${swiftCode}`);
});
