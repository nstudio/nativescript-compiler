import Foundation

// Runtime helpers emitted by @nstudio/nativescript-compiler-octane: mounting roots, external stores, and JSX value coercions.

/// Normalizes an Octane JSX attribute value for `kitSet`: unwraps `JSNullish` and drops `undefined`/`null`.
public func octaneValue(_ value: Any?) -> Any? {
    let flat = jsFlat(value)
    if jsIsNullish(flat) { return nil }
    return flat
}

/// Normalizes an Octane JSX `class`/`className` binding to a CSS class string.
public func octaneClassName(_ value: Any?) -> String {
    guard let flat = jsFlat(value), !jsIsNullish(flat) else { return "" }
    if let s = flat as? String { return s }
    if let arr = flat as? JSArrayProtocol {
        return arr.jsAnyElements.compactMap { el -> String? in
            let v = jsFlat(el)
            if let s = v as? String, !s.isEmpty { return s }
            return nil
        }.joined(separator: " ")
    }
    return jsTruthy(flat) ? jsToString(flat) : ""
}

/// Converts a `JSArray` or Swift array into the typed `[T]` slice `ForEach` / `ForEachFragment` iterates.
public func octaneItems<T>(_ items: JSArray<T>) -> [T] { Array(items) }
public func octaneItems<T>(_ items: JSArray<T>?) -> [T] { items.map { Array($0) } ?? [] }
public func octaneItems<T>(_ items: [T]) -> [T] { items }
public func octaneItems<T>(_ items: [T]?) -> [T] { items ?? [] }

public func octaneItems(_ items: Any?) -> [Any] {
    guard let flat = jsFlat(items) else { return [] }
    if let arr = flat as? JSArrayProtocol { return arr.jsAnyElements.compactMap { jsFlat($0) } }
    if let arr = flat as? [Any] { return arr }
    if let arr = flat as? [Any?] { return arr.compactMap { jsFlat($0) } }
    return []
}

/// An Octane root mounted into a NativeScript host view (`renderNativeScriptApp(host, Component)`).
public final class OctaneRoot: JSDynamic, JSMemberKeyed {
    nonisolated deinit {}
    private let owner: Owner
    private weak var host: ViewBase?
    private var child: ViewBase?
    private var unmounted = false

    public init(host: ViewBase, _ render: () throws -> ViewBase) {
        self.owner = Owner(parent: nil)
        self.host = host
        jsReport {
            let view = try self.owner.run { try EffectOrder.detached(render) }
            self.child = view
            host.kitAddChild(view)
        }
    }

    public func unmount() {
        guard !unmounted else { return }
        unmounted = true
        owner.dispose()
        if let view = child, let host = host {
            if let layout = host as? LayoutBase, let v = view as? View {
                jsReport { try layout.removeChild(v) }
            } else if let contentView = host as? ContentView, contentView.content === view {
                contentView.content = nil
            }
        }
        child = nil
        host = nil
    }

    public subscript(jsKey key: String) -> Any? {
        get {
            switch key {
            case "unmount": return { this, _ in ((jsFlat(this) as? OctaneRoot) ?? self).unmount(); return nil } as JSMethod
            default: return nil
            }
        }
        set {}
    }
    public var jsKeys: [String] { [] }
    public var jsClassName: String? { "OctaneRoot" }
    public func jsHasMember(_ key: String) -> Bool { key == "unmount" }
}

private struct ExternalStoreKey: Hashable {
    let owner: ObjectIdentifier?
    let site: String
}

private var externalStores: [ExternalStoreKey: Signal<Int>] = [:]

/// Subscribes an external store (`useSyncExternalStore`) to the current `Owner` and reads its latest snapshot.
public func jsExternalStore<T>(_ site: String, subscribe: Any?, snapshot: () throws -> T) rethrows -> T {
    let owner = Owner.current
    let key = ExternalStoreKey(owner: owner.map(ObjectIdentifier.init), site: site)
    let version: Signal<Int>
    if let existing = externalStores[key] {
        version = existing
    } else {
        let sig = Signal<Int>(0)
        externalStores[key] = sig
        let listener: () -> Void = {
            Reactivity.event { sig.value += 1 }
        }
        var unsubscribe: Any? = nil
        untrack {
            jsReport { unsubscribe = try jsCall(subscribe, listener) }
        }
        owner?.onCleanup {
            externalStores.removeValue(forKey: key)
            if let unsub = jsFlat(unsubscribe) {
                jsReport { _ = try jsCall(unsub) }
            }
        }
        version = sig
    }
    _ = version.value
    return try snapshot()
}
