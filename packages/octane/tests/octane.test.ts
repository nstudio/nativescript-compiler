import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { useCore } from '../core-api.ts';
import adapter from '../index.ts';
import { kotlinHooks, swiftHooks } from '../hooks.ts';

const syntax = { ident: (s: string) => s, string: (s: string) => JSON.stringify(s) };
useCore({ ts, swift: syntax, kotlin: syntax } as never);

test('octane adapter exposes apple and android runtime kits', () => {
	const a = adapter({ ts, swift: syntax, kotlin: syntax } as never);
	assert.equal(a.kit?.apple, 'kit-apple');
	assert.equal(a.kit?.android, 'kit-android');
	assert.ok(a.package);
	assert.ok(existsSync(join(a.package.root, 'kit-apple', 'OctaneKit.swift')));
	assert.ok(existsSync(join(a.package.root, 'kit-android', 'OctaneKit.kt')));
});

test('octane hooks strip registerElement and use disambiguated componentClass in OctaneRoot', () => {
	const sf = ts.createSourceFile(
		'/app/src/index.ts',
		`renderNativeScriptApp(page, App); registerElement('drawer', Drawer);`,
		ts.ScriptTarget.Latest,
		true,
	);
	const declSf = ts.createSourceFile('/app/node_modules/@nativescript-community/octane/index.d.ts', 'export declare function renderNativeScriptApp(...a: any[]): any; export declare function registerElement(...a: any[]): void;', ts.ScriptTarget.Latest, true);
	const renderCall = (sf.statements[0] as ts.ExpressionStatement).expression as ts.CallExpression;
	const registerCall = (sf.statements[1] as ts.ExpressionStatement).expression as ts.CallExpression;

	const fakeView = {
		components: new Map([['App', { props: [], members: { render: 'render' }, className: 'App__App_octane' }]]),
		expr: (e: ts.Expression) => e.getText(),
		coerce: (e: ts.Expression) => e.getText(),
		typeOf: () => 'Any?',
		error: (_n: unknown, msg: string) => new Error(msg),
	};

	const renderDecl = declSf.statements[0] as ts.FunctionDeclaration;
	const registerDecl = declSf.statements[1] as ts.FunctionDeclaration;

	const swiftRender = swiftHooks.globalCall!(fakeView as never, 'renderNativeScriptApp', renderCall, renderDecl, true);
	assert.equal(swiftRender, 'OctaneRoot(host: page) { try App__App_octane().render() }');
	const swiftReg = swiftHooks.globalCall!(fakeView as never, 'registerElement', registerCall, registerDecl, true);
	assert.equal(swiftReg, '()');

	const kotlinRender = kotlinHooks.globalCall!(fakeView as never, 'renderNativeScriptApp', renderCall, renderDecl, true);
	assert.equal(kotlinRender, 'OctaneRoot(page) { App__App_octane().render() }');
	const kotlinReg = kotlinHooks.globalCall!(fakeView as never, 'registerElement', registerCall, registerDecl, true);
	assert.equal(kotlinReg, 'Unit');
});
