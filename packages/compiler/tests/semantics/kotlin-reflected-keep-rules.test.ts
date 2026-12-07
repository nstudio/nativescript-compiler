// What a release APK's R8 keeps of the Java classes generated Kotlin reaches reflectively: a class built by jsNew (a
// constructor chosen when it runs, from untyped arguments) keeps its constructors, as R8 drops those no code calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reflectedMemberRules } from '../../src/targets/android/build.ts';

function rulesOf(kotlin: string): string {
	const dir = mkdtempSync(join(tmpdir(), 'keep-rules-'));
	try {
		writeFileSync(join(dir, 'pie.kt'), kotlin);
		return reflectedMemberRules([dir]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('a Java class jsNew constructs keeps its constructors, a nested one by its binary name', () => {
	const rules = rulesOf(`
		val entry = jsUnchecked<com.github.mikephil.charting.data.PieEntry>(
			jsJavaArgument(
				jsNew(
					com.github.mikephil.charting.data.PieEntry::class.java,
					jsGet(value, "value"),
				)
			)
		)
		val spec = jsNew(_root_ide_package_.android.view.View.MeasureSpec::class.java)
	`);
	assert.match(rules, /-keepclassmembers class com\.github\.mikephil\.charting\.data\.PieEntry \{\n {4}<init>\(\.\.\.\);\n\}/);
	assert.match(rules, /-keepclassmembers class android\.view\.View\$MeasureSpec \{/);
	assert.match(rules, /public \*\*\* value\(\.\.\.\);/);
});

test('a constructor the code calls statically, or a class jsNew names unqualified (the kit\'s own), adds no rule', () => {
	assert.equal(rulesOf('val e = com.github.mikephil.charting.data.PieEntry(1f)\nval o = jsNew(ctor, 1.0)\nval t = jsNew(CustomTransition::class.java)'), '');
});

test('ktfmt-wrapped jsNew class references and JSJavaPackage lookups keep their classes', () => {
	const rules = rulesOf(`
		val ts = jsNew(
			com.example.media.DefaultTrackSelector::class
				.java,
			ctx,
		)
		val pkg = JSJavaPackage("androidx.core.view")
	`);
	assert.match(rules, /-keepclassmembers class com\.example\.media\.DefaultTrackSelector \{\n {4}<init>\(\.\.\.\);\n\}/);
	assert.match(rules, /-keep class androidx\.core\.view\.\* \{ \*; \}/);
});
