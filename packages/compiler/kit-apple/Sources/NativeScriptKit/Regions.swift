import Foundation

/// A run of a container's children that a template's `if` or `for` owns.
/// The container keeps static children and regions in template order and
/// rebuilds its child list when a region changes (`RegionHost`). A row or
/// branch with an `if` or `for` of its own holds regions nested in this one.
public final class Region: RegionHost {
    nonisolated deinit {}
    weak var host: RegionHost?
    private var parts: [RegionPart] = []
    private var proxied: [(String, Any?)] = []

    public init(host: RegionHost?) { self.host = host }

    public var views: [ViewBase] { parts.flatMap(\.views) }

    /// Layout attributes proxied from a fragment component's host element (`<my-card col="1">`) onto its child views.
    public func kitProxy(_ name: String, _ value: Any?) {
        if let idx = proxied.firstIndex(where: { $0.0 == name }) { proxied[idx] = (name, value) }
        else { proxied.append((name, value)) }
        for v in views { v.kitSet(name, value) }
    }

    private func inheritedProxied() -> [(String, Any?)] {
        var chain: [Region] = []
        var cur: Region? = self
        while let r = cur {
            if !r.proxied.isEmpty { chain.append(r) }
            cur = r.host as? Region
        }
        guard !chain.isEmpty else { return [] }
        var merged: [(String, Any?)] = []
        for r in chain.reversed() {
            for entry in r.proxied {
                if let idx = merged.firstIndex(where: { $0.0 == entry.0 }) { merged[idx] = entry }
                else { merged.append(entry) }
            }
        }
        return merged
    }

    private func applyProxied(to targetViews: [ViewBase]) {
        let props = inheritedProxied()
        guard !props.isEmpty else { return }
        for v in targetViews {
            for (k, val) in props { v.kitSet(k, val) }
        }
    }

    /// Set by `Choose` while it renders a branch: the branch's first `attach` replaces the old views.
    var replacing = false

    public func set(_ views: [ViewBase]) {
        replacing = false
        parts = views.map { .view($0) }
        applyProxied(to: views)
        host?.regionChanged(self)
    }

    public func set(parts: [RegionPart]) {
        replacing = false
        self.parts = parts
        applyProxied(to: self.views)
        host?.regionChanged(self)
    }

    /// Puts a view of the content being rendered in place now, for frameworks
    /// that insert views top-down; the render's result settles their order.
    public func attach(_ view: ViewBase) {
        if replacing { parts = [] }
        replacing = false
        parts.append(.view(view))
        applyProxied(to: [view])
        host?.regionChanged(self)
    }

    /// A region nested in a row or branch of this one changed: so did this one.
    public func regionChanged(_ region: Region) {
        if !proxied.isEmpty { applyProxied(to: region.views) }
        host?.regionChanged(self)
    }
}

public enum RegionPart {
    case view(ViewBase)
    case region(Region)

    var views: [ViewBase] {
        switch self {
        case .view(let view): return [view]
        case .region(let region): return region.views
        }
    }
}

/// The views of a row or branch that has an `if` or `for` of its own: its static views and nested regions, in template order.
public final class RegionFragment {
    nonisolated deinit {}
    let owner: Region
    public var parts: [RegionPart] = []

    public init(_ owner: Region) { self.owner = owner }

    public func addChild(_ view: ViewBase) { parts.append(.view(view)) }
    public func addTemplateChild(_ view: ViewBase) { addChild(view) }

    public func addRegion() -> Region {
        let region = Region(host: owner)
        parts.append(.region(region))
        return region
    }
}

/// A container whose children include regions.
public protocol RegionHost: AnyObject {
    func regionChanged(_ region: Region)
}

/// A template site whose content failed to render: the error is reported as uncaught, as the frameworks' error
/// handlers report it, and the site shows nothing while the rest of the page renders. A failure that repeats (an
/// effect re-running, every row of a list) is reported once, until the site renders again.
public final class RenderReports {
    nonisolated deinit {}
    /// Where the template is (`Home (home): if`), named in the reported error's stack.
    let site: String
    private var last: String?

    public init(_ site: String) { self.site = site }

    public func succeeded() { last = nil }

    public func failed(_ error: Error) {
        let value = jsCaught(error)
        let key = "\(type(of: value as Any)) \(jsToString(value))"
        if key == last { return }
        last = key
        report(value)
    }

    /// A read the site makes (a condition, the items, a key) threw: reported each time it does.
    func threw(_ error: Error) { report(jsCaught(error)) }

    private func report(_ value: Any?) {
        if !site.isEmpty, let object = jsFlat(value) as? JSError {
            let frame = "    at \(site)"
            let stack = object.stack
            if !stack.contains(frame) {
                let lines = stack.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
                object.stack = lines.count > 1 ? "\(lines[0])\n\(frame)\n\(lines[1])" : "\(stack)\n\(frame)"
            }
        }
        jsReportUncaught(value)
    }

    /// The content `render` makes in `owner`, or none when it throws; what it made before throwing goes with `owner`.
    func parts(_ owner: Owner, _ render: () throws -> [RegionPart]) -> [RegionPart]? {
        do {
            return try owner.run(render)
        } catch {
            owner.dispose()
            failed(error)
            return nil
        }
    }
}

/// `v-if`/`v-else-if`/`v-else`, `@if`/`@else`, `{#if}`, `<Show>`, `cond && <X/>`:
/// the views of the branch `which` selects, rebuilt only when the selection changes. A selection that throws is
/// reported, and the region keeps the branch it shows (none before a selection is read).
public func Choose(_ region: Region, _ which: @escaping () throws -> Int, site: String = "", render: @escaping (Int) throws -> [ViewBase]) {
    ChooseParts(region, which, site: site) { branch in try render(branch).map { .view($0) } }
}

public func ChooseFragment(_ region: Region, _ which: @escaping () throws -> Int, site: String = "", render: @escaping (Int) throws -> RegionFragment) {
    ChooseParts(region, which, site: site) { branch in try render(branch).parts }
}

private func ChooseParts(_ region: Region, _ which: @escaping () throws -> Int, site: String, render: @escaping (Int) throws -> [RegionPart]) {
    var current: Int?
    var branch: Owner?
    let reports = RenderReports(site)
    Owner.current?.onCleanup { branch?.dispose() }
    Effect {
        let value: Int
        do { value = try which() } catch { reports.threw(error); return }
        if value == current { return }
        current = value
        untrack {
            branch?.dispose()
            let owner = Owner(parent: nil)
            branch = owner
            region.replacing = true
            // A branch that throws stays empty until the selection changes: the effect is not run again for it.
            let parts = reports.parts(owner) { try render(value) }
            if parts != nil { reports.succeeded() }
            region.set(parts: parts ?? [])
        }
    }
}

public func If(_ region: Region, _ condition: @escaping () throws -> Bool, then: @escaping () throws -> [ViewBase], else otherwise: (() throws -> [ViewBase])? = nil) {
    Choose(region, { try condition() ? 0 : 1 }) { $0 == 0 ? try then() : (try otherwise?() ?? []) }
}

/// `v-for`, `@for`, `{#each}`, `<For>`, `.map()`: one set of views per item,
/// kept by key across changes, so a row that stays keeps its views and state. Items or a key that throw are
/// reported, and the rows stay as they are (none before the items are read).
public func For<Item>(_ region: Region, _ items: @escaping () throws -> [Item], key: @escaping (Item, Double) throws -> String, site: String = "", render: @escaping (Item, Double) throws -> [ViewBase]) {
    ForParts(region, items, key: key, site: site) { item, index in try render(item, index).map { .view($0) } }
}

/// `For` whose rows have an `if` or `for` of their own.
public func ForFragment<Item>(_ region: Region, _ items: @escaping () throws -> [Item], key: @escaping (Item, Double) throws -> String, site: String = "", render: @escaping (Item, Double) throws -> RegionFragment) {
    ForParts(region, items, key: key, site: site) { item, index in try render(item, index).parts }
}

private func ForParts<Item>(_ region: Region, _ items: @escaping () throws -> [Item], key: @escaping (Item, Double) throws -> String, site: String, render: @escaping (Item, Double) throws -> [RegionPart]) {
    var rows: [String: (parts: [RegionPart], owner: Owner)] = [:]
    var order: [String]?
    let reports = RenderReports(site)
    Owner.current?.onCleanup { for row in rows.values { row.owner.dispose() } }
    Effect {
        let list: [Item]
        do { list = try items() } catch { reports.threw(error); return }
        untrack {
            guard let keys = rowKeys(list, key, reports) else { return }
            var next: [String: (parts: [RegionPart], owner: Owner)] = [:]
            var parts: [RegionPart] = []
            var failed = false
            for (index, item) in list.enumerated() {
                let k = keys[index]
                // A row that throws is kept empty under its key, so later updates do not render it again.
                let row = rows.removeValue(forKey: k) ?? {
                    let owner = Owner(parent: nil)
                    let made = reports.parts(owner) { try render(item, Double(index)) }
                    if made == nil { failed = true }
                    return (made ?? [], owner)
                }()
                next[k] = row
                parts.append(contentsOf: row.parts)
            }
            if !failed { reports.succeeded() }
            for removed in rows.values { removed.owner.dispose() }
            rows = next
            // A re-run that finds the same rows changes nothing.
            if Reactivity.rerunsUnchanged && keys == order { return }
            order = keys
            region.set(parts: parts)
        }
    }
}

/// The rows' keys, every one read before any row is touched: none, the error reported, where a key throws.
/// Duplicate keys still render, as the frameworks do in development.
private func rowKeys<Item>(_ list: [Item], _ key: (Item, Double) throws -> String, _ reports: RenderReports) -> [String]? {
    var seen = Set<String>()
    var keys: [String] = []
    do {
        for (index, item) in list.enumerated() {
            var k = try key(item, Double(index))
            while seen.contains(k) { k += "\u{0}" }
            seen.insert(k)
            keys.append(k)
        }
    } catch {
        reports.threw(error)
        return nil
    }
    return keys
}

/// A keyed row whose item and index follow the list: a row kept by its key
/// renders the item now at that key, as a component re-rendered with new props does.
public final class ForRow<Item> {
    nonisolated deinit {}
    public let item: Signal<Item>
    public let index: Signal<Double>

    init(_ item: Item, _ index: Double) {
        self.item = Signal(item, equals: { jsSameValue(typed: $0, $1) })
        self.index = Signal(index)
    }
}

public func ForEach<Item>(_ region: Region, _ items: @escaping () throws -> [Item], key: @escaping (Item, Double) throws -> String, site: String = "", render: @escaping (ForRow<Item>) throws -> [ViewBase]) {
    ForEachParts(region, items, key: key, site: site) { row in try render(row).map { .view($0) } }
}

public func ForEachFragment<Item>(_ region: Region, _ items: @escaping () throws -> [Item], key: @escaping (Item, Double) throws -> String, site: String = "", render: @escaping (ForRow<Item>) throws -> RegionFragment) {
    ForEachParts(region, items, key: key, site: site) { row in try render(row).parts }
}

private func ForEachParts<Item>(_ region: Region, _ items: @escaping () throws -> [Item], key: @escaping (Item, Double) throws -> String, site: String, render: @escaping (ForRow<Item>) throws -> [RegionPart]) {
    var rows: [String: (row: ForRow<Item>, parts: [RegionPart], owner: Owner)] = [:]
    var order: [String]?
    let reports = RenderReports(site)
    Owner.current?.onCleanup { for row in rows.values { row.owner.dispose() } }
    Effect {
        let list: [Item]
        do { list = try items() } catch { reports.threw(error); return }
        untrack {
            guard let keys = rowKeys(list, key, reports) else { return }
            var next: [String: (row: ForRow<Item>, parts: [RegionPart], owner: Owner)] = [:]
            var parts: [RegionPart] = []
            var failed = false
            for (index, item) in list.enumerated() {
                let k = keys[index]
                let entry: (row: ForRow<Item>, parts: [RegionPart], owner: Owner)
                if let kept = rows.removeValue(forKey: k) {
                    kept.row.item.value = item
                    kept.row.index.value = Double(index)
                    entry = kept
                } else {
                    let owner = Owner(parent: nil)
                    let row = ForRow(item, Double(index))
                    let made = reports.parts(owner) { try render(row) }
                    if made == nil { failed = true }
                    entry = (row, made ?? [], owner)
                }
                next[k] = entry
                parts.append(contentsOf: entry.parts)
            }
            if !failed { reports.succeeded() }
            for removed in rows.values { removed.owner.dispose() }
            rows = next
            if Reactivity.rerunsUnchanged && keys == order { return }
            order = keys
            region.set(parts: parts)
        }
    }
}
