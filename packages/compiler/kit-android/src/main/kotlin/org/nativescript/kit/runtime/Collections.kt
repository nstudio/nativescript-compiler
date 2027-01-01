package org.nativescript.kit

import java.lang.ref.WeakReference

/** SameValueZero for collection keys: strings by code units, numbers by value with NaN equal to NaN and -0 to +0, objects (tuples and data classes too) by identity. */
private fun jsSameKey(a: Any?, b: Any?): Boolean {
    if (a === b) return true
    if (a == null || b == null) return false
    if (a is String) return b is String && a == b
    if (a is Double && b is Double) {
        val x: Double = a
        val y: Double = b
        return x == y || (x.isNaN() && y.isNaN())
    }
    return jsSameOtherKey(a, b)
}

/** jsSameKey past strings and numbers, kept apart so the common keys' path stays small enough to inline. */
private fun jsSameOtherKey(a: Any, b: Any): Boolean {
    if (a is JSNullish<*> || b is JSNullish<*>) return a is JSNullish<*> && b is JSNullish<*> && jsSameKey(a.jsAny, b.jsAny)
    val x = jsIdentity(a) ?: return false
    val y = jsIdentity(b) ?: return false
    if (x === y) return true
    if (x.isFunctionKey() || y.isFunctionKey()) return jsSameFunction(jsKeyFunction(x), jsKeyFunction(y))
    if (x is Boolean && y is Boolean) return x == y
    if (x is JSBigInt || y is JSBigInt) return x == y
    val m = jsNumeric(x)
    val n = jsNumeric(y)
    if (m != null || n != null) return m != null && n != null && (m == n || (m.isNaN() && n.isNaN()))
    return false
}

private fun Any.isFunctionKey(): Boolean = this is JSAdapted || this is JSFunction || this is kotlin.reflect.KCallable<*>

/** The function a key stands for: an adapter's or an untyped wrapper's original. References to one function are equal, not identical. */
private fun jsKeyFunction(f: Any): Any {
    var g = f
    while (true) g = when (g) { is JSAdapted -> g.original; is JSFunction -> g.original ?: return g; else -> return g }
}

/** A hash agreeing with jsSameKey. */
private fun doubleKeyHash(d: Double): Int {
    if (d == 0.0) return 0
    val bits = if (d.isNaN()) 0x7ff8000000000000L else java.lang.Double.doubleToRawLongBits(d)
    return (bits xor (bits ushr 32)).toInt()
}

private fun jsKeyHash(key: Any?): Int = when (key) {
    null -> 0
    is String -> key.hashCode()
    is Double -> doubleKeyHash(key)
    else -> jsOtherKeyHash(key)
}

private fun jsOtherKeyHash(key: Any): Int = when (key) {
    is JSNullish<*> -> jsKeyHash(key.jsAny)
    is JSAdapted, is JSFunction, is kotlin.reflect.KCallable<*> -> jsKeyFunction(key).let { if (it is kotlin.reflect.KCallable<*>) it.hashCode() else System.identityHashCode(it) }
    is Boolean, is JSBigInt -> key.hashCode()
    else -> jsNumeric(key)?.let { doubleKeyHash(it) } ?: System.identityHashCode(jsIdentity(key))
}

internal class JSCollectionCursor {
    var position = 0
    var done = false
}

/**
 * Insertion-ordered entries with tombstones in parallel arrays, indexed by chained hashing as V8's OrderedHashTable
 * is: a bucket holds its newest entry, `chain` each entry's older neighbour. Iteration follows JavaScript when the
 * collection changes underneath it: added entries are visited, deleted ones not yet reached are skipped, and after
 * `clear()` iteration resumes from the start of whatever is added next.
 */
internal class JSOrderedTable(private val withValues: Boolean) {
    // Empty until the first entry: most of core's maps and sets (a style's CSS variables, a state's change map) stay empty,
    // and five arrays of eight each cost a view a few hundred bytes apiece.
    private var keys: Array<Any?> = NO_VALUES
    private var values: Array<Any?> = NO_VALUES
    private var hashes = NO_INTS
    private var chain = NO_INTS
    private var buckets = NO_INTS
    private var shift = 32
    /** Entries used, tombstones included. */
    private var used = 0
    var live = 0
        private set
    private val cursors = ArrayList<WeakReference<JSCollectionCursor>>()

    private fun bucket(hash: Int): Int = (hash * -0x61c88647) ushr shift

    /** The entry holding `key`, or -1. */
    fun find(key: Any?): Int {
        if (used == 0) return -1
        val hash = jsKeyHash(key)
        val ks = keys
        val h = hashes
        val ch = chain
        var e = buckets[bucket(hash)]
        while (e >= 0) {
            if (h[e] == hash && jsSameKey(ks[e], key)) return e
            e = ch[e]
        }
        return -1
    }

    fun key(entry: Int): Any? = keys[entry]
    fun value(entry: Int): Any? = values[entry]
    fun setValue(entry: Int, value: Any?) { values[entry] = value }

    /** Single-hash insert/update for `Map.set`. Returns true if the entry changed (or when `checkSame` is false). */
    fun put(key: Any?, value: Any?, checkSame: Boolean): Boolean {
        val hash = jsKeyHash(key)
        if (used > 0) {
            val ks = keys
            val h = hashes
            val ch = chain
            var e = buckets[bucket(hash)]
            while (e >= 0) {
                if (h[e] == hash && jsSameKey(ks[e], key)) {
                    if (checkSame && jsSameValue(values[e], value)) return false
                    values[e] = value
                    return true
                }
                e = ch[e]
            }
        }
        if (used == keys.size) rebuild()
        val e = used++
        keys[e] = jsNormalizedKey(key)
        values[e] = value
        hashes[e] = hash
        val b = bucket(hash)
        chain[e] = buckets[b]
        buckets[b] = e
        live++
        return true
    }

    /** Single-hash insert for `Set.add`. Returns true if `key` was newly added. */
    fun addKey(key: Any?): Boolean {
        val hash = jsKeyHash(key)
        if (used > 0) {
            val ks = keys
            val h = hashes
            val ch = chain
            var e = buckets[bucket(hash)]
            while (e >= 0) {
                if (h[e] == hash && jsSameKey(ks[e], key)) return false
                e = ch[e]
            }
        }
        if (used == keys.size) rebuild()
        val e = used++
        keys[e] = jsNormalizedKey(key)
        hashes[e] = hash
        val b = bucket(hash)
        chain[e] = buckets[b]
        buckets[b] = e
        live++
        return true
    }

    fun remove(key: Any?): Boolean {
        val e = find(key)
        if (e < 0) return false
        // The entry stays in its chain, matching nothing.
        keys[e] = DELETED
        if (withValues) values[e] = null
        live--
        return true
    }

    fun removeAll() {
        keys = NO_VALUES
        values = NO_VALUES
        hashes = NO_INTS
        chain = NO_INTS
        buckets = NO_INTS
        shift = 32
        used = 0
        live = 0
        for (weak in cursors) weak.get()?.position = 0
    }

    fun makeCursor(): JSCollectionCursor {
        val cursor = JSCollectionCursor()
        if (cursors.size >= 8) cursors.removeAll { it.get() == null }
        cursors.add(WeakReference(cursor))
        return cursor
    }

    /** The next live entry for `cursor`, or -1 when it is done. */
    fun next(cursor: JSCollectionCursor): Int {
        if (cursor.done) return -1
        val ks = keys
        while (cursor.position < used) {
            val e = cursor.position++
            if (ks[e] !== DELETED) return e
        }
        cursor.done = true
        // A finished iteration needs no repositioning: dropped now, not at the next GC.
        for (i in cursors.indices.reversed()) if (cursors[i].get().let { it == null || it === cursor }) cursors.removeAt(i)
        return -1
    }

    /** Full: twice the room, or the same room without tombstones when they are most of it. Cursors keep their place. */
    private fun rebuild() {
        val capacity = if (keys.isEmpty()) INITIAL_CAPACITY else if (live * 2 <= keys.size && keys.size >= 16) keys.size else keys.size * 2
        val newKeys = arrayOfNulls<Any?>(capacity)
        val newValues: Array<Any?> = if (withValues) arrayOfNulls(capacity) else NO_VALUES
        val newHashes = IntArray(capacity)
        val remap = IntArray(used + 1)
        var n = 0
        for (e in 0 until used) {
            remap[e] = n
            if (keys[e] === DELETED) continue
            newKeys[n] = keys[e]
            if (withValues) newValues[n] = values[e]
            newHashes[n] = hashes[e]
            n++
        }
        remap[used] = n
        cursors.removeAll { it.get() == null }
        for (weak in cursors) weak.get()?.let { it.position = remap[minOf(it.position, used)] }
        keys = newKeys
        values = newValues
        hashes = newHashes
        chain = IntArray(capacity)
        buckets = IntArray(capacity).also { it.fill(-1) }
        shift = 32 - Integer.numberOfTrailingZeros(capacity)
        used = n
        for (e in 0 until n) {
            val b = bucket(hashes[e])
            chain[e] = buckets[b]
            buckets[b] = e
        }
    }

    /** The live entries' indices, in order. */
    val entries: List<Int> get() = (0 until used).filter { keys[it] !== DELETED }

    private companion object {
        const val INITIAL_CAPACITY = 8
        val NO_VALUES = arrayOfNulls<Any?>(0)
        val NO_INTS = IntArray(0)
        /** A deleted entry's key: no key is it. */
        val DELETED = Any()
    }
}

/** A key as the collection stores it: -0 as +0. A boxed Double's `==` tells them apart, so the comparison is on the primitive. */
@Suppress("UNCHECKED_CAST")
private fun <K> jsNormalizedKey(key: K): K {
    if (key !is Double) return key
    val d: Double = key
    return if (d == 0.0) 0.0 as K else key
}

/** A JavaScript `Map`: insertion-ordered, reference semantics, SameValueZero keys. */
@Suppress("UNCHECKED_CAST")
open class JSMap<K, V>() : Iterable<Pair<K, V>>, JSReactiveConvertible {
    private val table = JSOrderedTable(withValues = true)
    var jsTracker: JSTracker? = null

    constructor(entries: Iterable<Pair<K, V>>) : this() {
        for ((k, v) in entries) set(k, v)
    }

    open fun get(key: K): V? {
        val tracker = jsTracker
        val e = table.find(key)
        if (tracker == null) return if (e < 0) null else table.value(e) as V
        tracker.track()
        val v = if (e < 0) null else table.value(e) as V
        jsReactiveAny(v)
        return v
    }

    open fun set(key: K, value: V): JSMap<K, V> {
        val tracker = jsTracker
        if (table.put(key, value, tracker != null)) tracker?.trigger()
        return this
    }

    open fun has(key: K): Boolean {
        jsTracker?.track()
        return table.find(key) >= 0
    }

    open fun delete(key: K): Boolean {
        val removed = table.remove(key)
        if (removed) jsTracker?.trigger()
        return removed
    }

    open fun clear() {
        if (table.live == 0) return
        table.removeAll()
        jsTracker?.trigger()
    }

    val size: Double get() { jsTracker?.track(); return table.live.toDouble() }

    fun forEach(f: (V) -> Unit) {
        val cursor = table.makeCursor()
        while (true) { val e = table.next(cursor); if (e < 0) break; f(table.value(e) as V) }
    }

    fun forEach(f: (V, K, JSMap<K, V>) -> Unit) {
        val cursor = table.makeCursor()
        while (true) { val e = table.next(cursor); if (e < 0) break; f(table.value(e) as V, table.key(e) as K, this) }
    }

    fun forEach(f: (V, K) -> Unit) {
        val cursor = table.makeCursor()
        while (true) { val e = table.next(cursor); if (e < 0) break; f(table.value(e) as V, table.key(e) as K) }
    }

    fun keys(): JSIterator<K> {
        jsTracker?.track()
        val cursor = table.makeCursor()
        return JSIterator { val e = table.next(cursor); if (e < 0) JSIterator.END else table.key(e) }
    }

    fun values(): JSIterator<V> {
        jsTracker?.track()
        val cursor = table.makeCursor()
        return JSIterator { val e = table.next(cursor); if (e < 0) JSIterator.END else table.value(e) }
    }

    fun entries(): JSIterator<Pair<K, V>> {
        jsTracker?.track()
        val cursor = table.makeCursor()
        return JSIterator { val e = table.next(cursor); if (e < 0) JSIterator.END else Pair(table.key(e) as K, table.value(e) as V) }
    }

    override fun iterator(): Iterator<Pair<K, V>> = entries()

    val jsEntries: List<Pair<Any?, Any?>> get() = table.entries.map { Pair(table.key(it), table.value(it)) }

    override fun jsMakeReactive() {
        if (jsTracker == null) jsTracker = JSTracker()
    }

    override fun toString(): String = jsInspect(this)

    companion object {
        /** Reads an untyped value as `JSMap<K, V>`, converting entries when their runtime representation differs (preserving identity when unchanged). */
        @Suppress("UNCHECKED_CAST")
        fun <K, V> fromJS(value: Any?, key: (Any?) -> K, valueFn: (Any?) -> V): JSMap<K, V> {
            val src = value as? JSMap<*, *> ?: throw JSException(JSTypeError("${jsTypeof(value)} is not a Map"))
            var changed = false
            val converted = ArrayList<Pair<K, V>>(src.size.toInt())
            for ((k, v) in src.jsEntries) {
                val ck = key(k)
                val cv = valueFn(v)
                if (ck !== k || cv !== v) changed = true
                converted.add(Pair(ck, cv))
            }
            if (!changed) return src as JSMap<K, V>
            val out = JSMap<K, V>()
            for ((k, v) in converted) out.set(k, v)
            return out
        }
    }
}

/** A JavaScript `Set`: insertion-ordered, reference semantics, SameValueZero values. */
@Suppress("UNCHECKED_CAST")
open class JSSet<T>() : Iterable<T>, JSReactiveConvertible {
    private val table = JSOrderedTable(withValues = false)
    var jsTracker: JSTracker? = null

    constructor(values: Iterable<T>) : this() {
        for (v in values) add(v)
    }

    open fun add(value: T): JSSet<T> {
        if (table.addKey(value)) jsTracker?.trigger()
        return this
    }

    open fun has(value: T): Boolean {
        jsTracker?.track()
        return table.find(value) >= 0
    }

    open fun delete(value: T): Boolean {
        val removed = table.remove(value)
        if (removed) jsTracker?.trigger()
        return removed
    }

    open fun clear() {
        if (table.live == 0) return
        table.removeAll()
        jsTracker?.trigger()
    }

    val size: Double get() { jsTracker?.track(); return table.live.toDouble() }

    fun forEach(f: (T) -> Unit) {
        val cursor = table.makeCursor()
        while (true) { val e = table.next(cursor); if (e < 0) break; f(table.key(e) as T) }
    }

    fun forEach(f: (T, T, JSSet<T>) -> Unit) {
        val cursor = table.makeCursor()
        while (true) { val e = table.next(cursor); if (e < 0) break; val v = table.key(e) as T; f(v, v, this) }
    }

    fun forEach(f: (T, T) -> Unit) {
        val cursor = table.makeCursor()
        while (true) { val e = table.next(cursor); if (e < 0) break; val v = table.key(e) as T; f(v, v) }
    }

    fun values(): JSIterator<T> {
        jsTracker?.track()
        val cursor = table.makeCursor()
        return JSIterator { val e = table.next(cursor); if (e < 0) JSIterator.END else table.key(e) }
    }

    fun keys(): JSIterator<T> = values()

    fun entries(): JSIterator<Pair<T, T>> {
        jsTracker?.track()
        val cursor = table.makeCursor()
        return JSIterator { val e = table.next(cursor); if (e < 0) JSIterator.END else (table.key(e) as T).let { Pair(it, it) } }
    }

    override fun iterator(): Iterator<T> = values()

    val jsValues: List<Any?> get() = table.entries.map { table.key(it) }

    override fun jsMakeReactive() {
        if (jsTracker == null) jsTracker = JSTracker()
    }

    override fun toString(): String = jsInspect(this)

    companion object {
        /** Reads an untyped value as `JSSet<T>`, converting elements when their runtime representation differs (preserving identity when unchanged). */
        @Suppress("UNCHECKED_CAST")
        fun <T> fromJS(value: Any?, element: (Any?) -> T): JSSet<T> {
            val src = value as? JSSet<*> ?: throw JSException(JSTypeError("${jsTypeof(value)} is not a Set"))
            var changed = false
            val converted = ArrayList<T>(src.size.toInt())
            for (v in src.jsValues) {
                val cv = element(v)
                if (cv !== v) changed = true
                converted.add(cv)
            }
            if (!changed) return src as JSSet<T>
            val out = JSSet<T>()
            for (v in converted) out.add(v)
            return out
        }
    }
}

/**
 * An object used as a dictionary (`Record<string, V>`, `{ [key: string]: V }`): JavaScript's
 * key order (integer-like keys ascending, then insertion order) and reference semantics.
 */
class JSRecord<V>(val obj: JSObject, val nilIsNull: Boolean = false) : JSDynamic, JSReactiveConvertible {
    internal var backing: JSDynamic? = null
    internal var unwrapsNull: Boolean = nilIsNull

    constructor(nilIsNull: Boolean = false) : this(JSObject(), nilIsNull)

    constructor(entries: List<Pair<String, V>>, nilIsNull: Boolean = false) : this(JSObject(), nilIsNull) {
        for ((k, v) in entries) obj[k] = if (nilIsNull) jsNulled(v) else v
    }

    @Suppress("UNCHECKED_CAST")
    private fun unwrapNull(raw: Any?): V? = (if (unwrapsNull && raw === JSNull) null else raw) as V?

    @Suppress("UNCHECKED_CAST")
    operator fun get(key: String): V? = unwrapNull(if (obj.has(key) || backing == null) obj.jsGet(key) else backing?.jsGet(key))

    operator fun set(key: String, value: V?) {
        val stored = if (nilIsNull) jsNulled(value) else value
        obj[key] = stored
        backing?.jsSet(key, stored)
    }

    fun delete(key: String): Boolean = obj.delete(key)
    fun has(key: String): Boolean = obj.has(key)

    val keys: JSArray<String> get() = JSArray(obj.jsKeys)
    @Suppress("UNCHECKED_CAST")
    val values: JSArray<V> get() = JSArray(obj.jsKeys.map { unwrapNull(obj[it]) as V })
    @Suppress("UNCHECKED_CAST")
    val entries: JSArray<Pair<String, V>> get() = JSArray(obj.jsKeys.map { Pair(it, unwrapNull(obj[it]) as V) })

    override fun jsGet(key: String): Any? = if (obj.has(key) || backing == null) obj.jsGet(key) else backing?.jsGet(key)
    override fun jsSet(key: String, value: Any?) {
        obj.jsSet(key, value)
        backing?.jsSet(key, value)
    }
    override val jsKeys: List<String> get() = obj.jsKeys
    override val jsClassName: String? get() = null

    override fun jsMakeReactive() = obj.jsMakeReactive()

    override fun toString(): String = jsInspect(this)
}

/**
 * An untyped value read as a dictionary (`Record<string, V>`): a plain object is
 * shared, so writes through either show in both; another object's own keys are copied
 * and its dynamic lookup (methods, getters) stays reachable as a fallback.
 */
@Suppress("UNCHECKED_CAST")
fun <V> jsRecordOrNull(value: Any?): JSRecord<V>? = when (value) {
    null, Unit, JSNull -> null
    is JSRecord<*> -> value as JSRecord<V>
    is JSObject -> JSRecord(value)
    is JSDynamic -> JSRecord<V>().also { r -> r.backing = value; for (k in value.jsKeys) r.obj[k] = value.jsGet(k) }
    else -> throw JSException(JSTypeError("${jsTypeof(value)} is not an object"))
}

fun <V> jsRecord(value: Any?): JSRecord<V> = jsRecordOrNull(value) ?: throw JSException(JSTypeError("Cannot convert undefined or null to object"))

/** An untyped value read as a dictionary of objects the program types: a copy, each entry read as one (as `jsArrayFrom` reads an array). */
fun <V> jsRecordFrom(value: Any?, element: (Any?) -> V): JSRecord<V> =
    JSRecord<V>().also { r ->
        val from = jsRecord<Any?>(value)
        for (k in from.jsKeys) {
            val raw = from.obj[k]
            val converted = element(raw)
            if (raw === JSNull && converted == null) {
                r.unwrapsNull = true
                r.obj[k] = JSNull
            } else {
                r.obj[k] = converted
            }
        }
    }
