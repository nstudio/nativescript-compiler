import test from 'node:test';
import assert from 'node:assert/strict';
import { parseClass } from '../../src/kotlin/native/classfiles.ts';

/** Builds a minimal JVM classfile with a single field and method carrying RuntimeVisibleTypeAnnotations (JVMS §4.7.20). */
function buildClassWithTypeAnnotations(): Buffer {
	const utf8: string[] = [];
	const pool: Buffer[] = [];
	const addUtf8 = (s: string): number => {
		const idx = utf8.indexOf(s);
		if (idx >= 0) return idx + 1;
		utf8.push(s);
		const bytes = Buffer.from(s, 'utf8');
		const entry = Buffer.alloc(3 + bytes.length);
		entry[0] = 1; // CONSTANT_Utf8
		entry.writeUInt16BE(bytes.length, 1);
		bytes.copy(entry, 3);
		pool.push(entry);
		return pool.length;
	};
	const addClass = (name: string): number => {
		const nameIdx = addUtf8(name);
		utf8.push('');
		const entry = Buffer.alloc(3);
		entry[0] = 7; // CONSTANT_Class
		entry.writeUInt16BE(nameIdx, 1);
		pool.push(entry);
		return pool.length;
	};

	const thisCls = addClass('org/example/Compat');
	const superCls = addClass('java/lang/Object');
	const fieldName = addUtf8('tag');
	const fieldDesc = addUtf8('Ljava/lang/String;');
	const methodName = addUtf8('check');
	const methodDesc = addUtf8('(Ljava/lang/String;Ljava/util/List;Ljava/lang/Object;)Ljava/lang/String;');
	const rvta = addUtf8('RuntimeVisibleTypeAnnotations');
	const nonNull = addUtf8('Lorg/jspecify/annotations/NonNull;');
	const nullable = addUtf8('Lorg/jspecify/annotations/Nullable;');

	const u2 = (n: number) => {
		const b = Buffer.alloc(2);
		b.writeUInt16BE(n, 0);
		return b;
	};
	const u4 = (n: number) => {
		const b = Buffer.alloc(4);
		b.writeUInt32BE(n, 0);
		return b;
	};
	const attr = (nameIdx: number, payload: Buffer) => Buffer.concat([u2(nameIdx), u4(payload.length), payload]);

	// Field `@NonNull String tag` (target_type = 0x13 FIELD, path_length = 0)
	const fieldTypeAnns = Buffer.concat([
		u2(1),
		Buffer.from([0x13, 0]),
		u2(nonNull),
		u2(0),
	]);
	const fieldInfo = Buffer.concat([
		u2(0x0001), // ACC_PUBLIC
		u2(fieldName),
		u2(fieldDesc),
		u2(1),
		attr(rvta, fieldTypeAnns),
	]);

	// Method `@Nullable String check(@NonNull String p0, List<@NonNull String> p1, @Nullable Object p2)`
	const methodTypeAnns = Buffer.concat([
		u2(4),
		// 1) METHOD_RETURN (0x14), path_length = 0 -> @Nullable
		Buffer.from([0x14, 0]),
		u2(nullable),
		u2(0),
		// 2) METHOD_FORMAL_PARAMETER (0x16), param_index = 0, path_length = 0 -> @NonNull
		Buffer.from([0x16, 0, 0]),
		u2(nonNull),
		u2(0),
		// 3) METHOD_FORMAL_PARAMETER (0x16), param_index = 1, path_length = 1 (TYPE_ARGUMENT kind=3, arg=0) -> @NonNull (must NOT mark param 1 itself)
		Buffer.from([0x16, 1, 1, 3, 0]),
		u2(nonNull),
		u2(0),
		// 4) METHOD_FORMAL_PARAMETER (0x16), param_index = 2, path_length = 0 -> @Nullable
		Buffer.from([0x16, 2, 0]),
		u2(nullable),
		u2(0),
	]);
	const methodInfo = Buffer.concat([
		u2(0x0009), // ACC_PUBLIC | ACC_STATIC
		u2(methodName),
		u2(methodDesc),
		u2(1),
		attr(rvta, methodTypeAnns),
	]);

	return Buffer.concat([
		Buffer.from([0xca, 0xfe, 0xba, 0xbe]), // magic
		u2(0), // minor
		u2(61), // major (Java 17)
		u2(pool.length + 1),
		...pool,
		u2(0x0021), // ACC_PUBLIC | ACC_SUPER
		u2(thisCls),
		u2(superCls),
		u2(0), // interfaces_count
		u2(1), // fields_count
		fieldInfo,
		u2(1), // methods_count
		methodInfo,
		u2(0), // class attributes_count
	]);
}

test('parseClass reads JSpecify TYPE_USE nullability from RuntimeVisibleTypeAnnotations', () => {
	const cls = parseClass(buildClassWithTypeAnnotations());
	const field = cls.fields.find((f) => f.name === 'tag');
	assert.equal(field?.nonNull, true);

	const method = cls.methods.find((m) => m.name === 'check');
	assert.equal(method?.nullable, true);
	assert.equal(method?.nonNullParams?.[0], true);
	assert.equal(method?.nonNullParams?.[1], undefined, 'TYPE_ARGUMENT @NonNull must not mark enclosing List parameter non-null');
	assert.equal(method?.nullableParams?.[2], true);
});
