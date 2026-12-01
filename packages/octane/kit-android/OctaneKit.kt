package org.nativescript.kit

// Runtime helpers emitted by @nstudio/nativescript-compiler-octane: mounting roots, external stores, and JSX value coercions.

/** Normalizes an Octane JSX attribute value for `kitSet`: unwraps `undefined`/`null`. */
fun octaneValue(value: Any?): Any? {
    val flat = jsBox(value)
    if (jsIsNullish(flat)) return null
    return flat
}

/** Normalizes an Octane JSX `class`/`className` binding to a CSS class string. */
fun octaneClassName(value: Any?): String {
    val flat = jsBox(value)
    if (jsIsNullish(flat)) return ""
    if (flat is String) return flat
    if (flat is JSArray<*>) {
        return flat.forItems.mapNotNull { el ->
            val v = jsBox(el)
            if (v is String && v.isNotEmpty()) v else null
        }.joinToString(" ")
    }
    return if (jsTruthy(flat)) jsToString(flat) else ""
}

/** Converts a `JSArray` or Kotlin list into the typed `List<T>` that `ForEach` / `ForEachFragment` iterates. */
fun <T> octaneItems(items: JSArray<T>?): List<T> = items?.forItems ?: emptyList()

@JvmName("octaneItemsList")
fun <T> octaneItems(items: List<T>?): List<T> = items ?: emptyList()

@JvmName("octaneItemsAny")
fun octaneItems(items: Any?): List<Any?> {
    val flat = jsBox(items) ?: return emptyList()
    return when (flat) {
        is JSArray<*> -> flat.forItems
        is List<*> -> flat
        is Iterable<*> -> flat.toList()
        else -> emptyList()
    }
}

/** An Octane root mounted into a NativeScript host view (`renderNativeScriptApp(host, Component)`). */
class OctaneRoot(host: ViewBase, render: () -> ViewBase) : JSDynamic {
    private val owner = Owner(null)
    private var hostRef: ViewBase? = host
    private var child: ViewBase? = null
    private var unmounted = false

    init {
        jsReport {
            val view = owner.run { EffectOrder.detached(render) }
            child = view
            host.kitAddChild(view)
        }
    }

    fun unmount() {
        if (unmounted) return
        unmounted = true
        owner.dispose()
        val view = child
        val host = hostRef
        if (view != null && host != null) {
            when (host) {
                is LayoutBase -> if (view is View) jsReport { host.removeChild(view) }
                is ContentView -> if (host.content === view) host.content = null
            }
        }
        child = null
        hostRef = null
    }

    override fun jsGet(key: String): Any? = when (key) {
        "unmount" -> JSMethod(0) { self, _ -> jsMethodReceiver(jsBox(self), this, OctaneRoot::class.java).unmount(); null }
        else -> null
    }
    override fun jsSet(key: String, value: Any?) {}
    override val jsKeys: List<String> get() = emptyList()
    override val jsClassName: String? get() = "OctaneRoot"
    override fun jsHasMember(key: String): Boolean = key == "unmount"
}

private data class ExternalStoreKey(val owner: Owner?, val site: String)

private val externalStores = HashMap<ExternalStoreKey, Signal<Int>>()

/** Subscribes an external store (`useSyncExternalStore`) to the current [Owner] and reads its latest snapshot. */
fun <T> jsExternalStore(site: String, subscribe: Any?, snapshot: () -> T): T {
    val owner = Owner.current
    val key = ExternalStoreKey(owner, site)
    val version = externalStores[key] ?: run {
        val sig = Signal(0)
        externalStores[key] = sig
        val listener: () -> Unit = {
            Reactivity.event { sig.value = sig.value + 1 }
        }
        var unsubscribe: Any? = null
        untrack {
            jsReport { unsubscribe = jsCall(subscribe, listener) }
        }
        owner?.onCleanup {
            externalStores.remove(key)
            val unsub = jsBox(unsubscribe)
            if (unsub != null) jsReport { jsCall(unsub) }
        }
        sig
    }
    version.value
    return snapshot()
}
