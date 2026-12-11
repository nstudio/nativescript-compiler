import Foundation

/// Thread-safe, zero-overhead-when-disabled behavioral verification trace emitter (`NS_VERIFY_EVENT <json>`).
/// Enabled only in `--verify-trace` verification builds via `_NSVerifyTrace.enable()`.
/// Underscore-prefixed so Swift's symbol graph omits it from the public kit API manifest.
public enum _NSVerifyTrace {
    nonisolated private final class State: @unchecked Sendable {
        nonisolated deinit {}
        let lock = NSLock()
        var enabled = false
        var seq = 0
    }

    nonisolated private static let state = State()

    nonisolated public static var enabled: Bool {
        state.lock.lock()
        let v = state.enabled
        state.lock.unlock()
        return v
    }

    /// Activates native verification tracing and sets `globalThis.__NS_VERIFY__ = true` for JS/TS checkpoints.
    public static func enable() {
        state.lock.lock()
        state.enabled = true
        state.lock.unlock()
        jsGlobalThis[jsKey: "__NS_VERIFY__"] = true
    }

    /// Disables verification tracing (primarily for tests).
    public static func disable() {
        state.lock.lock()
        state.enabled = false
        state.lock.unlock()
        jsGlobalThis[jsKey: "__NS_VERIFY__"] = false
    }

    /// Emits a single-line `NS_VERIFY_EVENT <json>` record to OSLog when verification tracing is enabled.
    nonisolated public static func emit(
        _ channel: String,
        _ action: String,
        target: String? = nil,
        payloadJson: String? = nil
    ) {
        state.lock.lock()
        if !state.enabled {
            state.lock.unlock()
            return
        }
        state.seq += 1
        let seq = state.seq
        state.lock.unlock()

        var parts = [
            "\"v\":1",
            "\"seq\":\(seq)",
            "\"channel\":\"\(escapeJson(channel))\"",
            "\"action\":\"\(escapeJson(action))\"",
        ]
        if let target, !target.isEmpty {
            parts.append("\"target\":\"\(escapeJson(target))\"")
        }
        if let payloadJson, !payloadJson.isEmpty {
            parts.append("\"payload\":\(payloadJson)")
        }
        let line = "NS_VERIFY_EVENT {\(parts.joined(separator: ","))}"
        NSLog("%@", line)
    }

    nonisolated public static func jsonString(_ value: String) -> String {
        "\"\(escapeJson(value))\""
    }

    nonisolated private static func escapeJson(_ s: String) -> String {
        var out = ""
        out.reserveCapacity(s.count)
        for ch in s {
            switch ch {
            case "\\": out += "\\\\"
            case "\"": out += "\\\""
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            default: out.append(ch)
            }
        }
        return out
    }
}
