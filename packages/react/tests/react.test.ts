import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { rewrite } from '../../compiler/src/api/rewrite.ts';
import { canonical, ELEMENTS, MODELS } from '../../compiler/src/api/elements.ts';
import { scopeTemplate } from '../../compiler/src/api/ir.ts';
import { useCore } from '../core-api.ts';
import adapter from '../index.ts';
import { reactComponent, reactScreens, zustandStore } from '../react.ts';

const coreStub = { ts, rewrite, canonical, ELEMENTS, MODELS, scopeTemplate } as never;
useCore(coreStub);

test('reactScreens extracts Navigator screens, initialRouteName, and container name', () => {
	const parsed = reactScreens(`
import * as React from 'react';
export const MainStack = () => (
  <BaseNavigationContainer>
    <StackNavigator.Navigator initialRouteName="Home">
      <StackNavigator.Screen name="Home" component={HomeScreen} />
      <StackNavigator.Screen name="Details" component={DetailsScreen} />
    </StackNavigator.Navigator>
  </BaseNavigationContainer>
);
`);
	assert.equal(parsed.initial, 'Home');
	assert.equal(parsed.container, 'MainStack');
	assert.deepEqual(parsed.screens.map((s) => ({ name: s.name, component: s.component })), [
		{ name: 'Home', component: 'HomeScreen' },
		{ name: 'Details', component: 'DetailsScreen' },
	]);
});

test('reactComponent lowers useState and JSX event/attribute bindings into a component class', () => {
	const src = `
import * as React from 'react';
export function HomeScreen() {
  const [count, setCount] = React.useState(0);
  return (
    <stackLayout>
      <label text={\`Count: \${count}\`} />
      <button text="Inc" onTap={() => setCount(count + 1)} />
    </stackLayout>
  );
}
`;
	const sf = ts.createSourceFile('/app/HomeScreen.tsx', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const fn = sf.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s))!;
	const comp = reactComponent('/app/HomeScreen.tsx', src, fn, [{ name: 'Home', component: 'HomeScreen' }], new Map([['/app/HomeScreen.tsx', src]]), new Map([['HomeScreen', '/app/HomeScreen.tsx']]));
	assert.equal(comp.name, 'HomeScreen');
	assert.ok(comp.source.includes('$state') || comp.source.includes('$signal'), `expected reactive state in lowered component:\n${comp.source}`);
	assert.ok(comp.template.length > 0);
});

test('zustandStore lowers create<T>()(...) store into a reactive store class', () => {
	const out = zustandStore(`
import { create } from 'zustand';
export const useCounter = create<CounterState>()((set) => ({
  count: 0,
  inc: () => set((s) => ({ count: s.count + 1 })),
}));
`);
	assert.ok(out && out.includes('class CounterStore'), `expected CounterStore in lowered zustand store:\n${out}`);
});

test('react adapter frontEnd throws a clear error when no <Navigator.Screen> is found', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-react-test-'));
	try {
		const entry = join(dir, 'app.ts');
		const screen = join(dir, 'App.tsx');
		writeFileSync(entry, 'export {};\n');
		writeFileSync(screen, 'export function App() { return <label text="Hi" />; }\n');
		const reactAdapter = adapter(coreStub);
		assert.throws(
			() =>
				reactAdapter.frontEnd({
					root: dir,
					entry,
					files: [entry, screen],
					sources: [entry],
					nodeModules: join(dir, 'node_modules'),
					platform: 'ios',
					aliased: () => null,
				} as never),
			/no <Navigator\.Screen> found/,
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('react adapter frontEnd lowers @nativescript-community/react 9.2 StackNavigator template', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-react19-test-'));
	try {
		mkdirSync(join(dir, 'src', 'components'), { recursive: true });
		const entry = join(dir, 'src', 'app.ts');
		const nav = join(dir, 'src', 'navigation.tsx');
		const mainStack = join(dir, 'src', 'components', 'MainStack.tsx');
		const screenOne = join(dir, 'src', 'components', 'ScreenOne.tsx');
		const screenTwo = join(dir, 'src', 'components', 'ScreenTwo.tsx');
		writeFileSync(entry, "import { Application } from '@nativescript/core';\nimport { startReactApp } from '@nativescript-community/react';\nimport { MainStack } from './components/MainStack';\nstartReactApp({ Application, root: MainStack });\n");
		writeFileSync(nav, "import { reconciler } from '@nativescript-community/react';\nimport { useEffect, useState } from 'react';\nexport function useNavigation() { return null as any; }\nexport function StackNavigator({ initialScreen }: { initialScreen: any }) {\n  const [stack] = useState([]);\n  useEffect(() => { for (const { page } of stack) {} }, [stack]);\n  return reconciler.createPortal(initialScreen, null, null, 'k');\n}\n");
		writeFileSync(mainStack, "import { StackNavigator } from '../navigation';\nimport { ScreenOne } from './ScreenOne';\nexport const MainStack = () => <StackNavigator initialScreen={<ScreenOne />} />;\n");
		writeFileSync(screenOne, "import { Dialogs } from '@nativescript/core';\nimport { useNavigation } from '../navigation';\nimport { ScreenTwo } from './ScreenTwo';\nexport function ScreenOne() {\n  const navigation = useNavigation();\n  return (<><actionbar title=\"Screen One\" /><stacklayout className=\"screen\"><label className=\"title\"><formattedstring><span className=\"fas\" text={'\\uf135'} /><span text=\" You're viewing screen one!\" /></formattedstring></label><button text=\"Go to next screen\" onTap={() => navigation.navigate(<ScreenTwo message=\"Hello, world!\" />)} /></stacklayout></>);\n}\n");
		writeFileSync(screenTwo, "import { useNavigation } from '../navigation';\nexport function ScreenTwo({ message }: { message: string }) {\n  const navigation = useNavigation();\n  return (<><actionbar title=\"Screen Two\" /><stacklayout className=\"screen\"><label text={`Message: ${message}`} /><button text=\"Go back\" onTap={() => navigation.goBack()} /></stacklayout></>);\n}\n");
		const reactAdapter = adapter(coreStub);
		const res = reactAdapter.frontEnd({
			root: dir,
			entry,
			files: [entry, nav, mainStack, screenOne, screenTwo],
			sources: [],
			nodeModules: join(dir, 'node_modules'),
			platform: 'ios',
			aliased: () => null,
		} as never);
		assert.equal(res.root, 'MainStack');
		const s1 = res.components.find((c) => c.name === 'ScreenOne')!;
		const s2 = res.components.find((c) => c.name === 'ScreenTwo')!;
		assert.ok(s1 && s1.page, 'ScreenOne should be a page component');
		assert.ok(s2 && s2.page, 'ScreenTwo should be a page component');
		assert.ok(s1.source.includes('$navigateTo(ScreenTwo, { props: { message: "Hello, world!" } })'), `expected $navigateTo rewrite:\n${s1.source}`);
		assert.ok(!s1.source.includes('../navigation'), `navigation import should be stripped:\n${s1.source}`);
		assert.ok(s2.source.includes('$Frame.topmost()?.goBack()'), `expected goBack rewrite:\n${s2.source}`);
		assert.deepEqual(s2.props, ['message']);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
