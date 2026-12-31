package org.nativescript.kit

// JSON.parse

/**
 * `JSON.parse(text)`: objects become `JSObject` (key order kept), arrays `JSArray<Any?>`, numbers
 * `Double`, `null` `jsNull`. Invalid text throws a SyntaxError with V8's message.
 */
fun jsJSONParse(text: String): Any? = JSONParser(text).parse()

/**
 * `JSON.parse(text, reviver)`: the reviver sees each value after the values inside it, called on its holder with its key;
 * a value it gives undefined for is deleted. A reviver that is not a function is ignored.
 */
fun jsJSONParse(text: String, reviver: Any?): Any? {
    val value = jsJSONParse(text)
    if (!jsIsFunction(reviver)) return value
    val root = JSObject()
    root[""] = value
    return jsJSONInternalize(root, "", reviver)
}

private fun jsJSONInternalize(holder: Any, key: String, reviver: Any?): Any? {
    val value = jsGet(holder, key)
    when (value) {
        is JSArray<*> -> {
            @Suppress("UNCHECKED_CAST") val array = value as JSArray<Any?>
            for (i in 0 until array.size) if (i < array.size) {
                val k = i.toString()
                val revived = jsJSONInternalize(array, k, reviver)
                if (revived == null) {
                    try { jsDelete(array, k) } catch (_: JSException) {}
                } else {
                    try { jsSet(array, k, revived) } catch (_: JSException) {}
                }
            }
        }
        is JSObject -> for (k in value.keys.toList()) {
            val revived = jsJSONInternalize(value, k, reviver)
            if (revived == null) value.delete(k) else value[k] = revived
        }
    }
    return if (reviver is JSMethod) jsBox(reviver.call(holder, arrayOf(key, value))) else jsCall(reviver, key, value)
}


/** 10^0 … 10^22: every one a double exactly. */
private val EXACT_POWERS_OF_TEN = DoubleArray(23).also { var p = 1.0; for (i in it.indices) { it[i] = p; p *= 10.0 } }

private val EXACT_LONG_POWERS_OF_TEN = LongArray(16).also { var p = 1L; for (i in it.indices) { it[i] = p; p *= 10 } }

/** How many property names a parse remembers, by hash: a name met again is the same String, its hash computed once. */
private const val KEY_CACHE_SIZE = 256
private const val SHAPE_CACHE_SIZE = 32

private class JSONParser(val source: String) {
    private val len = source.length
    var position = 0
    private val keyCache = arrayOfNulls<String>(KEY_CACHE_SIZE)
    private val keyIdCache = IntArray(KEY_CACHE_SIZE)
    private val keySpecialCache = BooleanArray(KEY_CACHE_SIZE)
    private var nextKeyId = 1
    private val shapeCache = arrayOfNulls<JSObjectShape>(SHAPE_CACHE_SIZE)
    private val shapeHashCache = IntArray(SHAPE_CACHE_SIZE)

    private var valStack = arrayOfNulls<Any?>(64)
    private var valSp = 0
    private var keyStack = Array(32) { "" }
    private var keyIdStack = IntArray(32)
    private var keySp = 0

    private var openIsObj = BooleanArray(16)
    private var openValStart = IntArray(16)
    private var openKeyStart = IntArray(16)
    private var openSpecial = BooleanArray(16)
    private var openCount = 0

    private var lastKeyId = 0
    private var lastKeySpecial = false

    private fun pushVal(v: Any?) {
        if (valSp == valStack.size) valStack = valStack.copyOf(valSp * 2)
        valStack[valSp++] = v
    }

    private fun pushOpen(isObj: Boolean, valStart: Int, keyStart: Int, special: Boolean) {
        if (openCount == openIsObj.size) {
            val next = openCount * 2
            openIsObj = openIsObj.copyOf(next)
            openValStart = openValStart.copyOf(next)
            openKeyStart = openKeyStart.copyOf(next)
            openSpecial = openSpecial.copyOf(next)
        }
        openIsObj[openCount] = isObj
        openValStart[openCount] = valStart
        openKeyStart[openCount] = keyStart
        openSpecial[openCount] = special
        openCount++
    }

    private fun pushKey(key: String, id: Int) {
        if (keySp == keyStack.size) {
            val next = keySp * 2
            val prev = keyStack
            keyStack = Array(next) { if (it < prev.size) prev[it] else "" }
            keyIdStack = keyIdStack.copyOf(next)
        }
        keyStack[keySp] = key
        keyIdStack[keySp++] = id
    }

    private fun buildObject(keyStart: Int, valStart: Int, hasSpecial: Boolean): JSObject {
        val count = keySp - keyStart
        if (!hasSpecial && count > 0) {
            var shapeHash = count * 0x9E3779B9.toInt()
            var allInterned = true
            for (i in 0 until count) {
                val kid = keyIdStack[keyStart + i]
                if (kid == 0) { allInterned = false; break }
                shapeHash = shapeHash * 31 + kid
            }
            if (allInterned) {
                val slot = (shapeHash xor (shapeHash ushr 16)) and (SHAPE_CACHE_SIZE - 1)
                val cached = shapeCache[slot]
                if (cached != null && shapeHashCache[slot] == shapeHash && cached.keyIds.size == count) {
                    val cids = cached.keyIds
                    var matched = true
                    for (i in 0 until count) {
                        if (cids[i] != keyIdStack[keyStart + i]) { matched = false; break }
                    }
                    if (matched) {
                        val arr = arrayOfNulls<Any?>(count)
                        System.arraycopy(valStack, valStart, arr, 0, count)
                        return JSObject(cached, arr)
                    }
                }
                var hasDuplicate = false
                if (count <= 16) {
                    outer@ for (i in 0 until count) {
                        val ki = keyIdStack[keyStart + i]
                        for (j in i + 1 until count) {
                            if (keyIdStack[keyStart + j] == ki) { hasDuplicate = true; break@outer }
                        }
                    }
                } else {
                    val seen = HashSet<String>(count * 2)
                    for (i in 0 until count) {
                        if (!seen.add(keyStack[keyStart + i])) { hasDuplicate = true; break }
                    }
                }
                if (!hasDuplicate) {
                    val ks = Array(count) { i -> keyStack[keyStart + i] }
                    val ids = IntArray(count) { i -> keyIdStack[keyStart + i] }
                    val shape = JSObjectShape(ks, ids)
                    shapeCache[slot] = shape
                    shapeHashCache[slot] = shapeHash
                    val arr = arrayOfNulls<Any?>(count)
                    System.arraycopy(valStack, valStart, arr, 0, count)
                    return JSObject(shape, arr)
                }
            }
        }
        val obj = JSObject()
        for (i in 0 until count) obj.defineParsed(keyStack[keyStart + i], valStack[valStart + i])
        return obj
    }

    fun parse(): Any? {
        if (source == "undefined" || source == "NaN" || source == "Infinity" || source == "[object Object]") {
            throw JSException(JSSyntaxError("\"$source\" is not valid JSON"))
        }
        val src = source
        val n = len
        var value: Any?
        parseValue@ while (true) {
            skipWhitespace()
            val p0 = position
            if (p0 >= n) throw unexpected()
            when (src[p0]) {
                '"' -> value = scanString()
                '-', in '0'..'9' -> value = scanNumber()
                't' -> { scanLiteral("true"); value = true }
                'f' -> { scanLiteral("false"); value = false }
                'n' -> { scanLiteral("null"); value = JSNull }
                '{' -> {
                    position = p0 + 1
                    skipWhitespace()
                    if (position < n && src[position] == '}') {
                        position++
                        value = JSObject()
                    } else {
                        val keyStart = keySp
                        val key = scanPropertyKey("Expected property name or '}'")
                        pushOpen(true, valSp, keyStart, lastKeySpecial)
                        pushKey(key, lastKeyId)
                        continue@parseValue
                    }
                }
                '[' -> {
                    position = p0 + 1
                    skipWhitespace()
                    if (position < n && src[position] == ']') {
                        position++
                        value = JSArray<Any?>()
                    } else {
                        pushOpen(false, valSp, keySp, false)
                        continue@parseValue
                    }
                }
                else -> throw unexpected()
            }
            while (openCount > 0) {
                val top = openCount - 1
                pushVal(value)
                skipWhitespace()
                val p = position
                if (openIsObj[top]) {
                    if (p < n && src[p] == ',') {
                        position = p + 1
                        skipWhitespace()
                        val key = scanPropertyKey("Expected double-quoted property name")
                        if (lastKeySpecial) openSpecial[top] = true
                        pushKey(key, lastKeyId)
                        continue@parseValue
                    }
                    if (p >= n || src[p] != '}') throw unexpected("Expected ',' or '}' after property value")
                    position = p + 1
                    val ks = openKeyStart[top]
                    val vs = openValStart[top]
                    value = buildObject(ks, vs, openSpecial[top])
                    keySp = ks
                    valSp = vs
                    openCount = top
                } else {
                    if (p < n && src[p] == ',') {
                        position = p + 1
                        continue@parseValue
                    }
                    if (p >= n || src[p] != ']') throw unexpected("Expected ',' or ']' after array element")
                    position = p + 1
                    val vs = openValStart[top]
                    val count = valSp - vs
                    val list = ArrayList<Any?>(count)
                    for (i in vs until valSp) list.add(valStack[i])
                    valSp = vs
                    openCount = top
                    value = JSArray(list)
                }
            }
            skipWhitespace()
            if (position < n) throw JSException(JSSyntaxError("Unexpected non-whitespace character after JSON ${location()}"))
            return value
        }
    }

    /** The code unit at the position, -1 at the end. */
    private fun peek(): Int = if (position < len) source[position].code else -1

    private fun skipWhitespace() {
        val src = source
        val n = len
        var p = position
        while (p < n) {
            val c = src[p]
            if (c == ' ' || c == '\n' || c == '\r' || c == '\t') p++ else break
        }
        position = p
    }

    private fun scanPropertyKey(message: String): String {
        if (position >= len || source[position] != '"') throw unexpected(message)
        val key = scanKey()
        skipWhitespace()
        if (position >= len || source[position] != ':') throw unexpected("Expected ':' after property name")
        position++
        return key
    }

    private fun scanLiteral(literal: String) {
        val src = source
        val n = len
        var p = position
        for (i in 0 until literal.length) {
            if (p >= n || src[p] != literal[i]) { position = p; throw unexpected() }
            p++
        }
        position = p
    }

    /**
     * A number as `Number(text)` reads it. Up to 15 significant digits and no exponent, the digits as an integer
     * divided by a power of ten is exact (both are doubles exactly, and the division rounds once).
     */
    private fun scanNumber(): Double {
        val src = source
        val n = len
        var p = position
        val start = p
        val negative = src[p] == '-'
        if (negative) {
            p++
            if (p >= n || src[p] !in '0'..'9') { position = p; throw error("No number after minus sign") }
        }
        var mantissa = 0L
        var digits = 0
        if (src[p] == '0') {
            p++
            if (p < n && src[p] in '0'..'9') { position = p; throw unexpected() }
        } else {
            while (p < n) {
                val d = src[p] - '0'
                if (d < 0 || d > 9) break
                mantissa = mantissa * 10L + d
                digits++
                p++
            }
        }
        var fraction = 0
        if (p < n && src[p] == '.') {
            p++
            if (p >= n || src[p] !in '0'..'9') { position = p; throw error("Unterminated fractional number") }
            while (p < n) {
                val d = src[p] - '0'
                if (d < 0 || d > 9) break
                mantissa = mantissa * 10L + d
                digits++
                fraction++
                p++
            }
        }
        if (p < n && (src[p] == 'e' || src[p] == 'E')) {
            p++
            if (p < n && (src[p] == '+' || src[p] == '-')) p++
            if (p >= n || src[p] !in '0'..'9') { position = p; throw error("Exponent part is missing a number") }
            while (p < n && src[p] in '0'..'9') p++
            position = p
            return src.substring(start, p).toDouble()
        }
        position = p
        if (digits > 15) return src.substring(start, p).toDouble()
        val magnitude = if (fraction == 0) mantissa.toDouble() else mantissa / EXACT_POWERS_OF_TEN[fraction]
        return if (negative) -magnitude else magnitude
    }

    /** A string without escapes is a substring of the text; one with escapes is built. */
    private fun scanString(): String {
        val src = source
        val n = len
        var p = position + 1
        val start = p
        while (p < n) {
            val c = src[p]
            if (c == '"') {
                position = p + 1
                return src.substring(start, p)
            }
            if (c == '\\' || c < ' ') break
            p++
        }
        position = p
        return scanEscapedString(start)
    }

    /** A property name: as scanString, the same String for a name met before (keyCache). */
    private fun scanKey(): String {
        val src = source
        val n = len
        var p = position + 1
        val start = p
        var hash = 0
        while (p < n) {
            val c = src[p]
            if (c == '"') {
                val length = p - start
                position = p + 1
                val slot = (hash xor (hash ushr 16)) and (KEY_CACHE_SIZE - 1)
                val known = keyCache[slot]
                if (known != null && known.length == length && known.hashCode() == hash && src.regionMatches(start, known, 0, length)) {
                    lastKeyId = keyIdCache[slot]
                    lastKeySpecial = keySpecialCache[slot]
                    return known
                }
                val key = src.substring(start, p)
                val special = length > 0 && (key[0] in '0'..'9' || key[0] == '\u0000')
                val id = nextKeyId++
                keyCache[slot] = key
                keyIdCache[slot] = id
                keySpecialCache[slot] = special
                lastKeyId = id
                lastKeySpecial = special
                return key
            }
            if (c == '\\' || c < ' ') break
            hash = 31 * hash + c.code
            p++
        }
        position = p
        val key = scanEscapedString(start)
        lastKeyId = 0
        lastKeySpecial = key.isNotEmpty() && (key[0] in '0'..'9' || key[0] == '\u0000')
        return key
    }

    /** The rest of a string from `start` (after its opening quote), where the position is at an escape or a bad character. */
    private fun scanEscapedString(start: Int): String {
        val out = StringBuilder()
        out.append(source, start, position)
        var segmentStart = position
        while (true) {
            if (position >= source.length) throw error("Unterminated string")
            val c = source[position]
            if (c == '"') {
                out.append(source, segmentStart, position)
                position++
                return out.toString()
            }
            if (c < ' ') throw error("Bad control character in string literal")
            if (c != '\\') {
                position++
                continue
            }
            out.append(source, segmentStart, position)
            position++
            if (position >= source.length) throw unexpected()
            when (source[position]) {
                '"' -> out.append('"')
                '\\' -> out.append('\\')
                '/' -> out.append('/')
                'b' -> out.append('\b')
                'f' -> out.append('\u000C')
                'n' -> out.append('\n')
                'r' -> out.append('\r')
                't' -> out.append('\t')
                'u' -> {
                    var code = 0
                    repeat(4) {
                        position++
                        if (position >= source.length) throw error("Bad Unicode escape")
                        val digit = Character.digit(source[position], 16)
                        if (digit < 0) throw error("Bad Unicode escape")
                        code = code * 16 + digit
                    }
                    out.append(code.toChar())
                }
                else -> throw error("Bad escaped character")
            }
            position++
            segmentStart = position
        }
    }

    private fun location(): String {
        var line = 1
        var lineStart = 0
        var i = 0
        while (i < position) {
            if (source[i] == '\r' && i < position - 1 && source[i + 1] == '\n') i++
            if (source[i] == '\r' || source[i] == '\n') {
                line++
                lineStart = i + 1
            }
            i++
        }
        return "at position $position (line $line column ${1 + position - lineStart})"
    }

    private fun error(message: String): JSException = JSException(JSSyntaxError("$message in JSON ${location()}"))

    /**
     * V8's ReportUnexpectedToken: an explicit message wins, then end of input, numbers and
     * strings, then the offending character with some context.
     */
    private fun unexpected(message: String? = null): JSException {
        if (message != null) return error(message)
        if (position >= source.length) return JSException(JSSyntaxError("Unexpected end of JSON input"))
        val c = source[position]
        if (c == '-' || c in '0'..'9') return error("Unexpected number")
        if (c == '"') return error("Unexpected string")
        val context = 10
        val n = source.length
        val text = when {
            n <= 2 * context + 1 -> "\"$source\""
            position < context -> "\"${source.substring(0, position + context)}\"..."
            position < n - context -> "...\"${source.substring(position - context, position + context)}\"..."
            else -> "...\"${source.substring(position - context)}\""
        }
        return JSException(JSSyntaxError("Unexpected token '$c', $text is not valid JSON"))
    }
}

// JSON.stringify

/**
 * `JSON.stringify(value, null, indent)`; null is JavaScript's `undefined` result. `indent` is
 * a number of spaces (at most 10) or a string (its first 10 code units). A cycle throws V8's TypeError.
 */
fun jsJSONStringify(value: Any?, indent: Any? = null, replacer: Any? = null): String? {
    var gap: String? = null
    val i = jsBox(indent)
    if (i is String) {
        if (i.isNotEmpty()) gap = i.substring(0, minOf(10, i.length))
    } else if (i != null) {
        val n = jsNumeric(i)
        // V8 keeps an empty gap for 0 < n < 1: line breaks without indentation.
        if (n != null && n > 0) gap = " ".repeat(minOf(10.0, n).toInt())
    }
    val writer = JSONWriter(gap)
    when (val r = jsBox(replacer)) {
        is JSArray<*> -> writer.allowed = r.storage.mapNotNull { k -> when (val b = jsBox(k)) { is String -> b; is Number -> jsNumberToString(b.toDouble()); else -> null } }.distinct()
        else -> if (jsIsFunction(r)) writer.replacer = r
    }
    // The wrapper a replacer sees as the holder of the top value.
    val holder: Any? = if (writer.replacer != null) JSObject().also { it[""] = value } else null
    return writer.write(holder, value)
}

/** A value with its own `toJSON()`, which JSON.stringify serializes in its place. */
interface JSToJSON {
    fun jsToJSON(key: String): Any?
}

/** A generated object shape with known fields that serializes directly without allocating key lists or boxing fields. */
interface JSJSONFastSerializable {
    val jsCanFastJSON: Boolean
    fun jsWriteJSONFast(writer: JSJSONFastWriter): Boolean
}

/** Fast-path callbacks passed to [JSJSONFastSerializable.jsWriteJSONFast]. */
interface JSJSONFastWriter {
    val out: StringBuilder
    fun appendNumber(v: Double)
    fun appendString(v: String)
    fun appendBool(v: Boolean)
    fun appendNumbersIfPlain(prefix: String, arr: Any?): Boolean
    fun appendStringsIfPlain(prefix: String, arr: Any?): Boolean
    fun writeField(prefix: String, key: String, value: Any?)
}

/** SerializeJSONProperty and its kin, writing into one builder. */
private class JSONWriter(val gap: String?) : JSJSONFastWriter {
    override val out = StringBuilder(256)
    private var currentFastOwner: Any? = null
    /** The arrays and objects being written, outermost first, and the key each is written under (for a cycle's message). */
    private val holders = ArrayList<Any>()
    private val holderKeys = ArrayList<String>()
    /** A function replacer, called on each value's holder with its key. */
    var replacer: Any? = null
    /** An array replacer: the object keys kept, in its order. */
    var allowed: List<String>? = null

    fun write(holder: Any?, value: Any?): String? = if (property(holder, "", -1, value, 0)) out.toString() else null

    /**
     * Writes the property `key` of `holder` (element `index` when `key` is null, its name made only where something
     * reads it). False when the value is one JSON leaves out (undefined, a function), with nothing written.
     */
    private fun property(holder: Any?, key: String?, index: Int, value: Any?, depth: Int): Boolean {
        var v = jsBox(value)
        if (v is JSJSONFastSerializable && gap == null && allowed == null && replacer == null && v.jsCanFastJSON) {
            enter(key ?: index.toString(), v)
            val prevOwner = currentFastOwner
            currentFastOwner = v
            val mark = out.length
            val ok = try {
                v.jsWriteJSONFast(this)
            } finally {
                currentFastOwner = prevOwner
                leave()
            }
            if (ok) return true
            out.setLength(mark)
        }
        if (v is JSObject) {
            val shape = v.parsedShape
            val vals = v.parsedValues
            val toJSON = if (shape != null && vals != null) {
                val idx = shape.index("toJSON")
                if (idx >= 0) vals[idx] else null
            } else if (v.isPlainFast) v.storage["toJSON"] else v.jsGet("toJSON")
            if (jsIsFunction(toJSON)) v = jsBox(jsCallValue(toJSON, v, false, key ?: index.toString()))
        } else if (v is JSToJSON) {
            v = jsBox(v.jsToJSON(key ?: index.toString()))
        } else if (v is JSDynamic && v !is JSError) {
            val toJSON = v.jsGet("toJSON")
            if (jsIsFunction(toJSON)) v = jsBox(jsCallValue(toJSON, v, false, key ?: index.toString()))
        }
        val r = replacer
        if (r != null) {
            if (v is JSDate) v = v.toJSON() ?: JSNull
            val name = key ?: index.toString()
            v = if (r is JSMethod) jsBox(r.call(holder, arrayOf(name, v))) else jsBox(jsCall(r, name, v))
        }
        when (v) {
            null -> return false
            JSNull -> out.append("null")
            is Boolean -> out.append(if (v) "true" else "false")
            is String -> appendJSONQuoted(out, v)
            is Double -> number(v)
            is JSDate -> {
                val iso = v.toJSON()
                if (iso == null) out.append("null") else appendJSONQuoted(out, iso)
            }
            is Function<*>, is JSFunction -> return false
            is JSBigInt -> throw JSException(JSTypeError("Do not know how to serialize a BigInt"))
            else -> {
                val n = jsNumeric(v)
                if (n != null) number(n)
                else when (v) {
                    is JSArray<*> -> {
                        val d = v.doubles
                        if (d != null && replacer == null) doubleArray(v, key ?: index.toString(), d, v.dSize, depth)
                        else array(v, key ?: index.toString(), v.storage, depth)
                    }
                    is JSMatch -> array(v, key ?: index.toString(), v.values.storage, depth)
                    is JSMatchIndices -> array(v, key ?: index.toString(), v.values.storage, depth)
                    is Pair<*, *> -> array(v, key ?: index.toString(), listOf(v.first, v.second), depth)
                    is Triple<*, *, *> -> array(v, key ?: index.toString(), listOf(v.first, v.second, v.third), depth)
                    is JSRegExp -> out.append("{}")
                    is JSObject -> if (v.isPlainFast && allowed == null && replacer == null) plainObj(v, key ?: index.toString(), depth) else obj(v, key ?: index.toString(), depth)
                    is JSDynamic -> obj(v, key ?: index.toString(), depth)
                    else -> out.append("{}")
                }
            }
        }
        return true
    }

    override fun appendNumber(v: Double) = number(v)

    override fun appendString(v: String) {
        appendJSONQuoted(out, v)
    }

    override fun appendBool(v: Boolean) {
        out.append(if (v) "true" else "false")
    }

    override fun appendNumbersIfPlain(prefix: String, arr: Any?): Boolean {
        if (arr !is JSArray<*>) return false
        val d = arr.doubles ?: return false
        out.append(prefix)
        out.append('[')
        val n = arr.dSize
        for (i in 0 until n) {
            if (i > 0) out.append(',')
            number(d[i])
        }
        out.append(']')
        return true
    }

    override fun appendStringsIfPlain(prefix: String, arr: Any?): Boolean {
        if (arr !is JSArray<*> || arr.doubles != null) return false
        val list = arr.storage
        val n = list.size
        for (i in 0 until n) if (list[i] !is String) return false
        out.append(prefix)
        out.append('[')
        for (i in 0 until n) {
            if (i > 0) out.append(',')
            appendJSONQuoted(out, list[i] as String)
        }
        out.append(']')
        return true
    }

    override fun writeField(prefix: String, key: String, value: Any?) {
        val mark = out.length
        out.append(prefix)
        if (!property(currentFastOwner, key, -1, value, 0)) out.setLength(mark)
    }

    /** A number as JSON writes it: an integer without a String in between, NaN and the infinities as null. */
    private fun number(v: Double) {
        when {
            v.isNaN() || v.isInfinite() -> out.append("null")
            // -0 is 0 here too.
            v == Math.rint(v) && Math.abs(v) < 9_007_199_254_740_992.0 -> out.append(v.toLong())
            !appendShortDecimal(v) -> out.append(jsNumberToString(v))
        }
    }

    /**
     * A non-integer `v` as Number::toString writes it, where that is at most 15 significant digits in fixed notation
     * (1e-6 ≤ |v| < 1e15); false otherwise, with nothing written. The first k whose m = rint(|v| × 10^k) reads back
     * as |v| (m / 10^k rounds once) gives the shortest digits: below 10^15 the product is within 0.25 of the shortest
     * decimal's m, and no other decimal with k digits after the point reads back as |v|.
     */
    private fun appendShortDecimal(v: Double): Boolean {
        val a = Math.abs(v)
        if (a < 1e-6 || a >= 1e15) return false
        for (k in 1..15) {
            val scale = EXACT_POWERS_OF_TEN[k]
            val scaled = a * scale
            if (scaled >= 1e15) return false
            val m = Math.rint(scaled)
            if (m / scale != a) continue
            val digits = m.toLong()
            val unit = EXACT_LONG_POWERS_OF_TEN[k]
            if (v < 0) out.append('-')
            out.append(digits / unit).append('.')
            val fraction = digits % unit
            var pad = unit / 10
            while (pad > fraction && pad > 1) {
                out.append('0')
                pad /= 10
            }
            out.append(fraction)
            return true
        }
        return false
    }

    private fun newline(depth: Int) {
        val g = gap ?: return
        out.append('\n')
        for (k in 0 until depth) out.append(g)
    }

    private fun enter(key: String, value: Any) {
        for (k in holders.indices) if (holders[k] === value) throw JSException(JSTypeError(circularMessage(k, key)))
        holders.add(value)
        holderKeys.add(key)
    }

    private fun leave() {
        holders.removeAt(holders.size - 1)
        holderKeys.removeAt(holderKeys.size - 1)
    }

    private fun doubleArray(owner: Any, key: String, elements: DoubleArray, count: Int, depth: Int) {
        enter(key, owner)
        if (count == 0) out.append("[]")
        else {
            out.append('[')
            for (i in 0 until count) {
                if (i > 0) out.append(',')
                newline(depth + 1)
                number(elements[i])
            }
            newline(depth)
            out.append(']')
        }
        leave()
    }

    private fun array(owner: Any, key: String, elements: List<Any?>, depth: Int) {
        enter(key, owner)
        if (elements.isEmpty()) out.append("[]")
        else {
            out.append('[')
            for (i in elements.indices) {
                if (i > 0) out.append(',')
                newline(depth + 1)
                if (!property(owner, null, i, elements[i], depth + 1)) out.append("null")
            }
            newline(depth)
            out.append(']')
        }
        leave()
    }

    /** Fast path for a plain JSObject with no replacer, filter, slots, prototype, or reactive tracker. */
    private fun plainObj(owner: JSObject, key: String, depth: Int) {
        enter(key, owner)
        out.append('{')
        var written = false
        val shape = owner.parsedShape
        val vs = owner.parsedValues
        if (shape != null && vs != null) {
            val ks = shape.keys
            for (i in ks.indices) {
                val k = ks[i]
                val mark = out.length
                if (written) out.append(',')
                newline(depth + 1)
                appendJSONQuoted(out, k)
                out.append(if (gap == null) ":" else ": ")
                if (property(owner, k, -1, vs[i], depth + 1)) written = true else out.setLength(mark)
            }
        } else {
            val keys = owner.namedKeys
            val map = owner.storage
            for (i in 0 until keys.size) {
                val k = keys[i]
                val mark = out.length
                if (written) out.append(',')
                newline(depth + 1)
                appendJSONQuoted(out, k)
                out.append(if (gap == null) ":" else ": ")
                if (property(owner, k, -1, map[k], depth + 1)) written = true else out.setLength(mark)
            }
        }
        if (written) newline(depth)
        out.append('}')
        leave()
    }

    /** SerializeJSONObject: the keys as they are on entry, each value read as it is written. */
    private fun obj(owner: JSDynamic, key: String, depth: Int) {
        enter(key, owner)
        val own = owner.jsKeys
        val keys = allowed?.filter { it in own } ?: own
        out.append('{')
        var written = false
        for (k in keys) {
            val mark = out.length
            if (written) out.append(',')
            newline(depth + 1)
            appendJSONQuoted(out, k)
            out.append(if (gap == null) ":" else ": ")
            if (property(owner, k, -1, owner.jsGet(k), depth + 1)) written = true else out.setLength(mark)
        }
        if (written) newline(depth)
        out.append('}')
        leave()
    }

    /** V8's CircularStructureMessageBuilder: the first two links of the cycle, an ellipsis, the last. */
    private fun circularMessage(start: Int, closingKey: String): String {
        val text = StringBuilder("Converting circular structure to JSON")
        text.append("\n    --> starting at object with constructor ").append(constructorName(holders[start]))
        var index = start + 1
        val prefixEnd = minOf(holders.size, index + 2)
        while (index < prefixEnd) { normalLine(text, index); index++ }
        if (holders.size > index + 1) text.append("\n    |     ...")
        index = maxOf(index, holders.size - 1)
        while (index < holders.size) { normalLine(text, index); index++ }
        text.append("\n    --- ").append(keyText(holders[holders.size - 1], closingKey)).append(" closes the circle")
        return text.toString()
    }

    private fun normalLine(text: StringBuilder, index: Int) {
        text.append("\n    |     ").append(keyText(holders[index - 1], holderKeys[index]))
            .append(" -> object with constructor ").append(constructorName(holders[index]))
    }

    private fun keyText(holder: Any, key: String): String =
        if (holder is JSArray<*> || holder is JSMatch || holder is JSMatchIndices || holder is Pair<*, *> || holder is Triple<*, *, *>) "index $key" else "property '$key'"

    private fun constructorName(value: Any): String = when (value) {
        is JSArray<*>, is JSMatch, is JSMatchIndices, is Pair<*, *>, is Triple<*, *, *> -> "'Array'"
        is JSDynamic -> "'${value.jsClassName ?: "Object"}'"
        else -> "'Object'"
    }
}

/** QuoteJSONString, well-formed: lone surrogates escape as `\uXXXX`. */
fun jsJSONQuote(s: String): String = appendJSONQuoted(StringBuilder(s.length + 2), s).toString()

private const val HEX_DIGITS = "0123456789abcdef"

/** QuoteJSONString into `out`: runs that need no escape are appended whole. */
internal fun appendJSONQuoted(out: StringBuilder, s: String): StringBuilder {
    out.append('"')
    var run = 0
    var i = 0
    while (i < s.length) {
        val c = s[i]
        if (c >= ' ' && c != '"' && c != '\\' && !Character.isSurrogate(c)) {
            i++
            continue
        }
        if (Character.isHighSurrogate(c) && i + 1 < s.length && Character.isLowSurrogate(s[i + 1])) {
            i += 2
            continue
        }
        out.append(s, run, i)
        when (c) {
            '"' -> out.append("\\\"")
            '\\' -> out.append("\\\\")
            '\b' -> out.append("\\b")
            '\u000C' -> out.append("\\f")
            '\n' -> out.append("\\n")
            '\r' -> out.append("\\r")
            '\t' -> out.append("\\t")
            else -> {
                val u = c.code
                out.append("\\u").append(HEX_DIGITS[u shr 12]).append(HEX_DIGITS[(u shr 8) and 15]).append(HEX_DIGITS[(u shr 4) and 15]).append(HEX_DIGITS[u and 15])
            }
        }
        i++
        run = i
    }
    return out.append(s, run, s.length).append('"')
}
