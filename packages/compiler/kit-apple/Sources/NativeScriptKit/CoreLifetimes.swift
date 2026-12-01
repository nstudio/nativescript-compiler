import Foundation

/// Where core keeps a view in a cycle that JavaScript's collector frees and reference counting cannot
/// (tools/kit/modules.mts `counterparts`).
enum CoreLifetimes {
    /// `CssState.onUnloaded`, letting go of the match too: its change map keys the view and its ancestors,
    /// which hold the state. Loading again matches anew, as `_matchInvalid` asks.
    static func cssStateUnloaded(_ state: CssState) throws {
        try state.unsubscribeFromDynamicUpdates()
        try state.stopKeyframeAnimations()
        state._match = CssState.emptyMatch
        state._appliedChangeMap = CssState.emptyChangeMap
        state._matchInvalid = true
    }

    /// `ViewBase.initNativeView`: runs any plugin `applyMixins` lifecycle hooks registered for views.
    static func viewInitNativeView(_ view: ViewBase) throws {
        ViewMixinHooks.runInitNativeView(view)
    }

    /// `ViewBase.disposeNativeView`: resets layout bounds, notifies listeners, and runs plugin `applyMixins` dispose hooks.
    static func viewDisposeNativeView(_ view: ViewBase) throws {
        view._oldLeft = 0
        view._oldTop = 0
        view._oldRight = 0
        view._oldBottom = 0
        try view.notify(EventData(jsObject: JSObject([("eventName", ViewBase.disposeNativeViewEvent), ("object", view)])))
        ViewMixinHooks.runDisposeNativeView(view)
    }
}
