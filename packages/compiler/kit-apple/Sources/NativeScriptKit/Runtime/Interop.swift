import Foundation
import CoreGraphics

/// `interop.Reference`: a cell a native out-parameter writes; `value` reads it as a number.
public final class InteropReference: JSDynamic {
    nonisolated deinit {}
    private var rawValue: Any?
    public var value: Any? {
        get {
            if let buf = rawValue as? JSArrayBuffer, buf.count > 0 {
                return Double(buf.bytes.load(as: UInt8.self))
            }
            return rawValue
        }
        set { rawValue = newValue }
    }

    public init(_ value: Any? = nil) { self.rawValue = value }

    public var cgFloat: CGFloat {
        get { CGFloat(jsToNumber(value)) }
        set { value = Double(newValue) }
    }
    public var int: Int {
        get { jsNativeInteger(jsToNumber(value), Int.self) }
        set { value = Double(newValue) }
    }
    public var bool: ObjCBool {
        get { ObjCBool(jsTruthy(value)) }
        set { value = newValue.boolValue }
    }
    /// An object out-parameter of the type the function writes (`CFTypeRef?` of `SecItemCopyMatching`), held as it.
    public subscript<T>(pointee type: T.Type) -> T? {
        get { rawValue as? T }
        set { rawValue = newValue }
    }
    /// Indexed byte access (`hashRef[i]`) over a buffer-backed reference (`new interop.Reference(interop.types.uint8, buf)`).
    public subscript(jsKey key: String) -> Any? {
        get {
            if let idx = Int(key), let buf = rawValue as? JSArrayBuffer, idx >= 0, idx < buf.count {
                return Double(buf.bytes.load(fromByteOffset: idx, as: UInt8.self))
            }
            return nil
        }
        set {
            if let idx = Int(key), let buf = rawValue as? JSArrayBuffer, idx >= 0, idx < buf.count {
                buf.bytes.storeBytes(of: UInt8(truncatingIfNeeded: Int(jsToNumber(newValue))), toByteOffset: idx, as: UInt8.self)
            }
        }
    }
    public var jsKeys: [String] { [] }
    public var jsClassName: String? { "Reference" }
    /// A Core Foundation error out-parameter: what the function writes is owned by the caller, and held as an NSError.
    public var cfError: Unmanaged<CFError>? {
        get { (rawValue as? NSError).map { Unmanaged.passUnretained(unsafeBitCast($0, to: CFError.self)) } }
        set { rawValue = newValue.map { $0.takeRetainedValue() as Error as NSError } }
    }
}

/// `new interop.Pointer()`: the null pointer, which a native out-parameter (`NSError **`) takes as no place to write.
public final class InteropPointer: JSDynamic {
    nonisolated deinit {}
    public init() {}
    public subscript(jsKey key: String) -> Any? { get { nil } set {} }
    public var jsKeys: [String] { [] }
    public var jsClassName: String? { "Pointer" }
}
