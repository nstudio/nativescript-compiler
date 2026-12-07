import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callbackNeedsSync } from '../../src/semantics/threading.ts';
import { enteredGuard } from '../../src/kotlin/native/bridging.ts';
import { posted } from '../../src/swift/native/bridging.ts';

test('Android callback policy awaits non-void, arrays/varargs, and caller-owned mutable containers/out-params', () => {
	// Non-void always awaits.
	assert.equal(callbackNeedsSync('android', 'Z', ['Ljava/lang/String;']), true);
	assert.equal(callbackNeedsSync('android', 'Ljava/lang/Object;', []), true);
	// Arrays & varargs await (Socket.IO Emitter.Listener, OutputStream.write, BLE byte[]).
	assert.equal(callbackNeedsSync('android', 'V', ['[Ljava/lang/Object;']), true);
	assert.equal(callbackNeedsSync('android', 'V', ['[B', 'I']), true);
	// Mutable containers, buffers, drawing surfaces, bundles await.
	assert.equal(callbackNeedsSync('android', 'V', ['Ljava/util/Map;']), true);
	assert.equal(callbackNeedsSync('android', 'V', ['Ljava/util/List;']), true);
	assert.equal(callbackNeedsSync('android', 'V', ['Ljava/nio/ByteBuffer;']), true);
	assert.equal(callbackNeedsSync('android', 'V', ['Ljava/io/OutputStream;']), true);
	assert.equal(callbackNeedsSync('android', 'V', ['Landroid/graphics/Canvas;']), true);
	assert.equal(callbackNeedsSync('android', 'V', ['Landroid/os/Bundle;']), true);
	assert.equal(callbackNeedsSync('android', 'V', ['Landroid/view/Menu;']), true);
	assert.equal(callbackNeedsSync('android', 'V', ['Landroid/text/Editable;']), true);
	// Runnable.run and plain immutable notifications stay async (later) so thread.join() never deadlocks.
	assert.equal(callbackNeedsSync('android', 'V', [], { owner: 'java/lang/Runnable' }), false);
	assert.equal(callbackNeedsSync('android', 'V', ['Ljava/lang/String;']), false);
	assert.equal(callbackNeedsSync('android', 'V', ['Landroid/view/View;']), false);
	assert.equal(callbackNeedsSync('android', 'V', ['I', 'Z']), false);

	const mapGuard = enteredGuard('onHeaders', ['headers'], { m: { name: 'onHeaders', owner: 'com/example/HttpHook', descriptor: '(Ljava/util/Map;)V', access: 0 }, params: ['Ljava/util/Map;'], ret: 'V' }, '');
	assert.match(mapGuard, /return it\.await \{ this\.onHeaders\(headers\) \}/);
	const runGuard = enteredGuard('run', [], { m: { name: 'run', owner: 'java/lang/Runnable', descriptor: '()V', access: 0 }, params: [], ret: 'V' }, '');
	assert.match(runGuard, /return it\.later \{ this\.run\(\) \}/);
});

test('iOS callback policy awaits non-void, pointers, inout, mutable Foundation/CG out-params, and non-escaping blocks', () => {
	// Non-void awaits (posted === false).
	assert.equal(posted('Bool', ['String']), false);
	// Unsafe pointers & inout await.
	assert.equal(posted('Void', ['UnsafeMutablePointer<ObjCBool>']), false);
	assert.equal(posted('Void', ['inout Bool']), false);
	// Mutable Foundation / CoreGraphics out-parameters await.
	assert.equal(posted('Void', ['NSMutableDictionary']), false);
	assert.equal(posted('Void', ['NSMutableURLRequest']), false);
	assert.equal(posted('Void', ['NSMutableArray?']), false);
	assert.equal(posted('Void', ['CGContext']), false);
	// Non-escaping closures await; escaping or optional closures may post.
	assert.equal(posted('Void', ['(Int) -> Void']), false);
	assert.equal(posted('Void', ['(Int) -> Void'], [0]), true);
	assert.equal(posted('Void', ['@escaping (Int) -> Void']), true);
	assert.equal(posted('Void', ['((Int) -> Void)?']), true);
	// Plain immutable notifications post asynchronously.
	assert.equal(posted('Void', ['String', 'Int']), true);
	assert.equal(posted('Void', ['UIView']), true);
});
