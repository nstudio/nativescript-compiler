# HeyKiddo Qualification Pass — Learnings, Architecture Audit, & `ns compile verify` Roadmap

> **Subject app:** `heykiddo-talk-angular` (`com.heykiddo.talk`) — 151 Angular components, 250 modules, NgRx + RxJS + signals, 40+ native iOS/Android plugins (RevenueCat, Firebase suite, Klaviyo, Canvas/Skia, Rive, ExoPlayer, PDF, Charts, WebView, Lottie, Drawer, BottomNavigation, Material Tabs, GestureHandler, Speech/TTS, ImageCacheIt, etc.).
> **Branch:** `feat/many-plugins-with-large-base` (checkpointed at `ef0b43e`).

---

## 1. Executive Summary

| Dimension | iOS (Swift) | Android (Kotlin / JVM) |
| :--- | :--- | :--- |
| **Translation (`ns-compiled`)** | Complete (0 translator errors) | Complete (0 translator errors) |
| **Native Build** | **0 errors, 0 warning-suppression flags** (Xcode / `swiftc` clean) | **0 Kotlin compile errors** (down from 814), **121 MB debug APK assembled cleanly** |
| **Runtime Verification** | **Complete** — all primary screens verified interactively on booted `iPhone 18 Pro` simulator | **Complete** — verified interactively on `Pixel_9_API_36_gapis` (Signup, Login, Forgot Password modal, Onboarding Q1 → Q2 → Q3 → Add User `4 of 7` with 3-level nested `<page-router-outlet>`, OpenGL `@nativescript/canvas`, and reactive `FormBuilder.group`) |
| **Compiler Regression Tests** | `ios-qualification.test.ts`, `issues-58-65.test.ts`, `test:compiler`, Angular release checks green | `android-qualification.test.ts` added & green alongside `ios-qualification.test.ts`, `issues-58-65.test.ts`, `test:compiler`, and Swift/Kotlin Angular release checks |
| **Known Quality Gaps (User-Reported on iOS)** | Card spacing/margin discrepancies vs standard NativeScript; slow app launch & TTI | Not yet benchmarked against standard V8 Android build |

This pass stress-tested `@nstudio/nativescript-compiler` against a real, non-trivial production NativeScript Angular codebase with 40+ community and commercial plugins. Nearly every failure clustered into **six recurring structural gaps** rather than isolated one-off bugs.

---

## 2. iOS Qualification: Problem Patterns & Solutions

### 2.1 Swift Compiler & Scale Limits
- **Monolithic `__Objects.swift` (146K+ lines):** All synthesized structural shape classes (`Object_*`) were emitted into a single Swift file, causing extreme `swiftc` memory/compile times and hitting Swift type-checker complexity limits.
  - **Solution:** Sharded `__Objects.swift` into bounded chunks (35 files on HeyKiddo) and refreshed `kit-index.json` / Swift module layout.
- **Warning suppression crutch:** Early builds relied on `SWIFT_SUPPRESS_WARNINGS=YES`.
  - **Solution:** Eliminated generated warnings (unused variables, redundant casts, availability/concurrency warnings) so the app builds cleanly with default Xcode warning settings.

### 2.2 Objective-C / Swift Interop & Native Plugin Gaps
- **Protocol/delegate conformance & ObjC selectors:** Plugins implementing ObjC delegates (`UITableViewDelegate`, `WKNavigationDelegate`, `UNUserNotificationCenterDelegate`, RevenueCat/Branch/Firebase delegates) exposed missing `@objc` selector matching, optional protocol requirement bridging, and `NSObject` subclass initializer synthesis.
- **Nullable / IUO bridging & `AnyObject` casts:** Objective-C APIs typed as `any` or non-strict in `.d.ts` files returned `nil` or bridged types (`NSNumber`, `NSString`, `NSDictionary`, `NSArray`) where Swift expected concrete types.
  - **Solution:** Hardened `kit-apple/Sources/NativeScriptKit/Runtime/Native.swift`, `Interop.swift`, and `swift/native/*` bridging helpers (`jsCast`, `jsUnwrap`, block parameter adaptation, ObjC selector dispatch).
- **Plugin source vs published JS mismatches:** Several plugins had `patch-package` patches in `patches/` that had to be mirrored in `compiled/patches/` so compiled TypeScript sources matched runtime expectations (e.g., RevenueCat `Offering`, ExoPlayer, WebView, Drawer, Firebase, Klaviyo, TikTok, Branch).

### 2.3 Angular / RxJS / NgRx Lowering
- **Signals, `computed()`, and zoneless/zone change detection:** Component `input()`/`output()`/`model()`, `computed()` memos, `viewChild()`, `inject()`, and `@Injectable` singletons interacted with RxJS `Observable`/`Subject`/`BehaviorSubject` and NgRx `Store`/`Effects`/`ComponentStore`.
  - **Solution:** Extended `packages/angular/angular.ts`, `packages/angular/swift.ts`, `AngularCore.swift`, `AngularRouter.swift`, `AngularHttp.swift`, and `AngularAPI.swift` for DI scoping, route params/resolvers, HTTP interceptors, reactive forms, and template binding checks.
- **Structural shapes & `Record<K, V>` / `Partial<T>`:** App services and NgRx reducers routinely spread objects (`{ ...state, ...patch }`), pass concrete shapes into `Record<string, any>` slots, and index records with dynamic keys.
  - **Solution:** Improved `structuralCopy`, spread-assignment synthesis, `JSRecord` ↔ shape conversions, and `JSNullish` (`null` vs `undefined`) tracking.

### 2.4 Runtime Bugs Caught on iOS Simulator
- **`JSON.parse(ApplicationSettings.getString(key, null))`:** Core's `getString` returned `nil` when absent, which was coalesced to `""` before `JSON.parse`, throwing `SyntaxError` on cold start. Fixed by preserving `null` → `"null"` for `JSON.parse` calls with nullable defaults.
- **View lifecycle, modals, tabs, & layout bridges:** Fixed `CoreBridge.swift` items binding, modal host presentation, and event listener identity/teardown across `Today`, `Library`, `Track` (Day/Week/Month), `Moments`, `Check-in`, `Ask Mae`, and `QOD`.

---

## 3. Android Qualification: Where Things Stand, What Was Learned, & What Is Left

### 3.1 Current State (Complete)
- **Kotlin compilation:** Driven from **814 errors → 0 errors** across 14 focused waves.
- **Packaging & DEX:** Debug APK builds cleanly (`heykiddotalkangular-debug.apk`, 121 MB) with `0` Kotlin errors, clean `:mergeExtDexDebug`, and clean `:dexBuilderDebug`.
- **Release build check (`:assembleRelease`):** `:kit:compileReleaseKotlin`, `:compileReleaseKotlin`, `:compileReleaseJavaWithJavac`, and `:lintVitalRelease` all pass with **0 errors**. `:minifyReleaseWithR8` only flags optional compile-only dependencies referenced inside two third-party shipped plugin AARs (`com.android.volley.*` in `app.rive.runtime.kotlin` and `okhttp3.JavaNetCookieJar` in `com.tonyodev.fetch2okhttp`); `targets/android/build.ts` now merges `App_Resources/Android/proguard-rules.pro` when provided so apps can supply plugin `-dontwarn` rules cleanly.
- **Emulator runtime verification (`Pixel_9_API_36_gapis`):** Cleared **13 Android runtime bugs** at root cause in `packages/compiler` and `packages/angular` until every interactive flow rendered and behaved cleanly with zero uncaught errors in `logcat`:
  1. `JSRealm.global` (`Realm.kt`): exposed `global`/`globalThis`, `zonedCallback`, and top-level Java package roots (`android`, `androidx`, `java`, `com`, `org`, `io`, `kotlin`).
  2. `JSON.parse(ApplicationSettings.getString(..., null))` (`kotlin/static-calls.ts`): coalesced null-default strings to `"null"` instead of `""`.
  3. Optional-chained nullable local (`kotlin/narrowing.ts`, `kotlin/native/calls.ts`): stopped wrapping optional-chain receivers in `(x ?: jsObjectRequired())?.member`.
  4. Nested kit class shadowing (`kotlin/literals.ts`): ignored nested kit types (`RegionPart.Child`) in `isShapeType()` so `JSON.parse` into app `interface Child` emits `Child.fromJS(...)` instead of `jsUnchecked<Child>`.
  5. NgRx `metaReducers` JVM type-erasure (`kotlin/conversion.ts`, `kotlin/overrides.ts`): adapted function-typed parameters whose returns need boundary conversion and avoided spurious `CHECKCAST` when adapting typed-return functions into `Any?`-returning slots.
  6. `Style` CSS `StackOverflowError` (`Values.kt`): skipped `JSDynamic` `JSPrototypes` fallback for `JSExpando` subclasses (`Style`, `ViewBase`) that already run `jsExpandoGet`/`jsExpandoSet`.
  7. Native Android type assertions in `lenientApp`/plugins (`kotlin/expressions.ts`, `kotlin/access.ts`): emitted safe `as?` cast instead of throwing `jsCast` on `as android.view.ViewGroup` over non-matching `View`s.
  8. `@ngrx/effects` `mergeEffects` (`Prototypes.kt`, `Values.kt`): attached non-enumerable `constructor` on `JSPrototypes.of(cls)` and exposed `Object.name = "Object"`.
  9. `UserAuthService` uninitialized enum field (`semantics/states/fields.ts`): included `b.lenientApp` in `placedField()`.
  10. Non-callable truthiness (`Dynamic.kt`, `Values.kt`): introduced `JSNonCallable` wrappers unwrapped by `jsTruthy`, fixing `[valueFormatter]="viewService.isIOS && viewService.valueFormatter"` firing `false is not a function` on every `TextField` keystroke.
  11. Nested unnamed `<page-router-outlet>` + `ActivatedRoute` hierarchy & `routeConfig` (`AngularRouter.kt`, `angular-rx.ts`, `modules.ts`, `AngularAPI.kt`): supported nested primary outlet chains (`parent`/`firstChild`/`children`/`root`/`pathFromRoot`, `routeConfig.path`, relative navigation via `relativeTo: this.route.parent`) and brought `NativeDialogRef` to iOS parity.
  12. `as const` tuples asserted to `readonly T[]` (`kotlin/expressions.ts`, `kotlin/overrides.ts`): converted `Pair`/`Triple` to `JSArray` via `jsArrayOf(...)` instead of failing `jsAs<JSArray>`.
  13. Reactive `FormBuilder.group` validator returning `Unit` (`Collections.kt`): treated `Unit` alongside `null`/`JSNull` in `jsRecordOrNull`.

### 3.2 Key Android-Specific Patterns Learned
1. **Emitted Kotlin type vs TypeScript checker type drift (the #1 source of Kotlin compile errors):**
   - Roughly **60%+ of the 814 Android errors** came from the same root mismatch: Kotlin's emitter widened/changed a declaration's Kotlin type (`T` → `T?`, `JSArray<T>` → `JSArray<T?>`, `JSNullish<T>`, `Any?`, `Memo<JSArray<T?>>`, erased generic `JSArray<Any?>`, or stub plugin base method `Unit` → `Any?`), while downstream read/call/assignment sites still consulted `this.typeOf(expr)` (the raw TS checker type) instead of the actual emitted Kotlin type.
2. **Java / Kotlin bytecode interop traps:**
   - **Ambient `declare namespace com { class ... }` inside `.ts` files** (not `.d.ts`): `appMember()` checked `!isDeclarationFile` without checking `!(decl.flags & ts.NodeFlags.Ambient)`, causing `PaywallActivityLauncher.launch(...)` to bypass native Java/Kotlin overload resolution and pass `jsNull` instead of `null`.
   - **Kotlin-compiled AARs (`@NonNull` / `@Nullable` & `@JvmOverloads`):** Inherited `@NonNull` annotations on supertype interfaces, generic type-var erasure (`<T>` / wildcards), read-only Kotlin collection interfaces (`List`/`Map` vs `MutableList`/`MutableMap`), and same-arity `@NativeClass` super-constructor dispatch all required bytecode-aware handling in `kotlin/native/*`.
   - **`jsNull` vs JVM `null`:** Untyped JS slots represent `null` as the sentinel object `jsNull`, which is never assignable to a Java reference parameter (`Offering?`, `ParcelizableFontProvider?`).
3. **JVM & Build-System Pitfalls (surfaced only after Kotlin frontend reached 0 errors):**
   - **JVM getter/setter signature clashes:** Kotlin generates `getFoo()`/`setFoo()` for properties, colliding with methods `fun getFoo()`/`fun setFoo()` in Angular services (`components.ts`) and subclasses of kit/plugin views (`BarLineChartBase.getScaleX` vs `View.scaleX`, `TabNavigation.setItems` vs `TabNavigationBase.items`). Fixed with `@get:JvmName`/`@set:JvmName` and `@JvmName("__fn_*")`.
   - **Case-insensitive filesystem `.class` collisions on macOS/Windows:** `Observable__Observable.class` vs `Observable__observable.class` and `Object_Today_...` vs `Object_today_...` silently overwrote each other before D8 dexing. Fixed by enforcing case-insensitive uniqueness in `ShapeMap` and Kotlin `topNames()` / `moduleSuffixedName()`.
   - **Duplicate plugin AARs:** Sibling plugins (`nativescript-klaviyo-push-sdk` shipping a prebuilt `nativescript_klaviyo_sdk.aar` alongside `nativescript-klaviyo-sdk` compiling its own) broke `:mergeExtDexDebug`. Fixed by deduplicating archives by filename in `native-android.ts`, preferring freshly built plugin AARs.
   - **Kotlin generic vs non-generic overload trap:** Adding a non-generic `ListView.bind(items: () -> Any?)` beside `fun <Item> ListView.bind(items: () -> JSArray<Item>?)` causes Kotlin to prefer the non-generic overload; wrapping non-`JSArray` sources with `jsListItems(...)` in `render.ts` avoided all ambiguity.

### 3.3 Remaining Follow-Ups for Android
1. **R8 optional plugin-dependency rules:** Add `App_Resources/Android/proguard-rules.pro` (now automatically merged by `targets/android/build.ts`) in apps using `rive-android` / `fetch2okhttp` with `-dontwarn com.android.volley.**` and `-dontwarn okhttp3.JavaNetCookieJar`, or consider narrow per-plugin consumer keep rules instead of whole-AAR `-keep class <pkg>.** { *; }`.
2. **Authenticated-session walkthrough & launch/TTI benchmark:** Sign in with a test account on Android to verify post-auth screens (`Today`, `Library`, `Track`, `Moments`, `Ask Mae`, `QOD`) and benchmark cold launch/TTI against the standard V8 Android build once `ns compile verify` lands.

---

## 4. Architectural Opportunities: Simpler Choices That Absorb Whole Classes of Bugs

Looking across the ~5,500 changed lines on this branch (`4,636+ / 906-` across 161 files), many individual fixes were symptoms of **five architectural asymmetries** that can be simplified into cleaner, deeper abstractions:

### 4.1 A Single Source of Truth for "Emitted Target Type" (`emittedTypeOf`)
- **Current pain:** Today, a symbol's actual Swift/Kotlin type is computed piecemeal across `declarations.ts`, `class-fields.ts`, `functions.ts`, `components.ts`, `overrides.ts`, and `global-calls.ts` (each adding nullability, `heldElements`, `JSNullish`, `Any?` widening, `Memo<T>`, `override` signature alignment, or `nullableDecls` side effects). Then every consumer (`placement.ts`, `access.ts`, `assignment.ts`, `builtins.ts`, `operators.ts`, `type-facts.ts`) tries to *reconstruct* what the declaration site probably emitted.
- **Simpler architecture:** Introduce a single, memoized **`DeclarationPlan` / `emittedTypeOf(symbolOrExpr)`** table computed in one pass before codegen (or lazily cached per symbol/declaration). Both the declaration emitter *and* every read/write/call/placement site read from the exact same table:
  - Field emitter asks `plan.fieldType(decl)` → emits `var x: T`
  - Read/write/placement asks `plan.valueType(expr)` → gets the *exact* `T` Kotlin/Swift actually has
  - `placement.ts` then needs **one** general coercion rule (`convert(expr, actualTargetType, expectedSlotType)`) instead of 15+ scattered special cases checking `rawDeclT`, `shapeFieldT`, `nullishInner`, `callRetT`, `heldArrT`, `objValuesEl`, `recordValT`, etc.
- **Impact:** Eliminates the single biggest bug factory across both Swift and Kotlin backends and handles unseen combinations (e.g., nested `JSNullish<JSArray<JSRecord<T?>>>`, computed signals returning records, callbacks over `Object.values(...)`) automatically.

### 4.2 Unify Cross-Backend Semantic Fixes in `packages/compiler/src/semantics/`
- **Current pain:** Several bugs fixed on iOS had to be rediscovered and re-fixed on Android (e.g., `JSON.parse(getString(..., null))`, `ComponentRef.instance`, ambient `declare namespace` inside `.ts` files, `switch` async lowering, empty/stub plugin overrides, `Signal` invocation, `Promise.then` mixed adoption).
- **Simpler architecture:** Keep a strict parity checklist & push every language-independent fact (null-default JSON parsing, ambient declaration detection, stub-method value override detection, container element nullability propagation, `JSRealm.global` built-ins) into `src/semantics/` and a shared runtime conformance test matrix that runs identically on both `kit-apple` and `kit-android`.

### 4.3 Unified JVM / Swift Symbol & Clash Planner
- **Current pain:** Name disambiguation lives in four separate places (`topNames()`, `ShapeMap`, `accessorJvmNames()`, and ad-hoc `@JvmName` checks in `class-fields.ts`, `class-accessors.ts`, `components.ts`, and `class-methods.ts`).
- **Simpler architecture:** A single backend-specific **Symbol Registry** that:
  1. Allocates all top-level type/shape/file names with platform rules (case-insensitive uniqueness on JVM; module/kit clash avoidance on both).
  2. Computes per-class JVM descriptor maps (`getX()`/`setX(T)` vs methods across the entire inheritance chain including `kit-index`) in one place so `class-fields.ts`, `class-accessors.ts`, `components.ts`, and `class-methods.ts` all query one `jvmNameFor(member)` helper instead of duplicating clash logic.

### 4.4 Unified Native Interop Descriptor & Overload Resolution
- **Current pain:** Native `.d.ts` declarations authored inside plugin `.ts` files (`declare namespace com { ... }`) vs external `.d.ts` vs classpath bytecode annotations (`@NonNull`, `@Nullable`, Kotlin metadata, `@JvmOverloads`) have edge cases around `appMember`, `jsNull` vs `null`, and inherited nullability.
- **Simpler architecture:** Classify every symbol once as `App | Core | Native(classpathClass)` (treating `NodeFlags.Ambient` identically to `.d.ts`), and let a single native argument marshaller guarantee the invariant: **no `jsNull` sentinel ever crosses into a typed Java/ObjC reference parameter**.

### 4.5 Declarative View Styling & Binding Parity Layer
- **Current pain (directly tied to observed iOS card margin/spacing discrepancies):** In standard NativeScript Angular, attributes, static `class`, `[ngClass]`, `[class.*]`, `[style.*]`, and component/global CSS pass through a single DOM/ViewBase property & `StyleScope` pipeline in a well-defined order (`createElement` → static attrs → dynamic bindings → `appendChild` → `onLoaded` → CSS selector matching). In compiled templates, static properties, `className` updates, inline styles, and `StyleScope` selector evaluation can apply in a subtly different order or miss invalidation when a dynamic class/style toggles, causing missing margins, collapsed padding, or overridden spacing on cards.
- **Simpler architecture:** Audit and unify the compiled template's view-initialization order against `@nativescript/angular`'s renderer order (static props → `className` → dynamic bindings → attach to parent → style/CSS application), and verify layout boxes automatically via `ns compile verify` (Section 6).

---

## 5. Compiler Refactoring & Quality Assessment

**Does the compiler still need refactoring after this pass to keep quality high?**
**Yes — targeted, surgical refactoring, not a rewrite.**

### Already Cleaned Up (iOS Pass)
- Sharded `__Objects.swift` out of a 146K-line monolith into 35 cleanly bounded files.
- Removed `SWIFT_SUPPRESS_WARNINGS=YES` and fixed underlying warning causes.
- Refreshed `kit-index.json` and locked down iOS fixes with `ios-qualification.test.ts`.

### Still Worth Refactoring (Post-Android Cleanup Pass)
1. **Extract `emittedTypeOf` / slim down `kotlin/placement.ts` & `kotlin/type-facts.ts`:**
   - During the 14 Android waves, `placement.ts` (now ~915 lines) and `type-facts.ts` (~420 lines) accumulated several layered fallback checks (`rawDeclT`, `shapeFieldT`, `nullishInner`, `callRetT`, `containerFrom`, `weakOrOptChain`). Consolidating those into a single `emittedTypeOf(expr)` helper will shrink `placement.ts`, make control flow obvious, and prevent ordering bugs (like the Wave 11 `pluginUninitField` regression).
2. **Unify `accessorJvmNames` / JVM clash resolution:**
   - Right now `class-fields.ts`, `class-accessors.ts`, `components.ts`, and `class-methods.ts` each perform pieces of `@JvmName` / `open`-dropping logic. Moving this into one `jvmMemberAnnotations(cls, member)` function eliminates duplication and closes any remaining subclass/service edge cases.
3. **Deduplicate `kotlin/builtins.ts` (`objValuesEl`) & `kotlin/access.ts`:**
   - `objValuesEl` in `builtins.ts` (lines 90–103) currently probes 5 different sources (`propFieldT`, `declArgT`, `initNullishT`, `initArgT`, `heldDeclT`) because `emittedTypeOf` doesn't exist yet. Once `emittedTypeOf` resolves variables through their `DeclarationPlan`, `objValuesEl` collapses to ~3 lines.
4. **Swift/Kotlin `kit` runtime parity audit:**
   - Compare `kit-apple` and `kit-android` runtime surfaces (`Realm.global`, `JSON.parse`, `Promise.thenAdoptAny`, `Signals.invoke`, `CoreBridge.jsListItems`, `WinterTC`, `Workers`) so both kits expose identical semantics and share test cases.
5. **Audit `compiled/patches/` vs upstream plugins:**
   - Distinguish patches that are genuine plugin bugs (candidates to upstream) from patches that worked around compiler limitations (which should be removed once the compiler handles them natively).

---

## 6. Next-Generation Verification: `ns compile verify`

The HeyKiddo iOS visual review surfaced two things that unit tests and "zero crash" smoke checks **cannot** catch:
1. **Visual / Layout Fidelity Gaps:** Cards with mismatched spacing, padding, or margins compared to the standard NativeScript V8 app.
2. **Launch & TTI Regressions:** Noticeably slower cold launch and Time-to-Interactive (TTI) compared to expectations for a natively compiled app.

A first-class **`ns compile verify`** command can turn both into automated, measurable, self-improving engineering gates.

### 6.1 Why HeyKiddo's Compiled Launch & TTI Are Currently Slow (Concrete Diagnosis)
Inspecting the generated `__Entry.swift` (940 lines) and `__Entry.kt` (374 lines) reveals the exact main-thread bottlenecks today:

1. **Eager synchronous execution of ALL module initializers before first frame:**
   - Every one of the ~200 `@nativescript/core` `__init_Core_*` modules **plus** all ~250 app and plugin `__init_*` functions run synchronously in `main()` (iOS) / `MainApplication.onCreate()` (Android) *before* the root window or launch activity renders its first frame.
   - Heavy plugins that are not needed on frame 1 (ExoPlayer, Rive, PDF, Canvas/Skia, Charts, Lottie, WebView, Klaviyo, TikTok, Branch, RevenueCat, Speech/TTS, FontIcon CSS loading) initialize eagerly during startup.
2. **Synchronous asset extraction on Android (`NativeScriptApplication.extractAppFiles(this)`):**
   - Runs synchronously inside `MainApplication.onCreate()`, blocking process startup before any UI is created.
3. **Synchronous CSS / StyleScope & FontIcon setup:**
   - Large Tailwind + SCSS stylesheets and `nativescript-fonticon` glyph maps are parsed/indexed synchronously on the main thread during bootstrap.
4. **Eager Angular root DI & NgRx store construction:**
   - Services injected into `AppComponent` or root providers run heavy constructors (`ApplicationSettings` reads, `JSON.parse`, RxJS subscriptions, SDK setup) synchronously before initial route paint.
5. **Debug build overhead vs Release build:**
   - Unoptimized Swift (`-Onone`) / Kotlin debug builds with full dynamic-dispatch/reflection checks and no LTO/R8 magnify startup time dramatically; `ns compile verify` must always support `--release` benchmarking alongside debug iteration.

### 6.2 Proposed `ns compile verify` Architecture

```bash
ns compile verify [app-dir] \
  --platform ios|android|both \
  --baseline v8|previous \
  --release \
  --flow ./verify-flows.json \
  --max-pixel-diff 0.5% \
  --max-layout-delta 2dp \
  --max-launch-ms 1200 \
  --max-tti-ms 2000 \
  --auto-optimize
```

#### Phase A — Dual-Build Launch & TTI Telemetry
Inject lightweight, zero-overhead signpost / timestamp probes (stripped in production builds unless `--profile` / `verify` is enabled) into both the **standard NativeScript baseline** and the **compiled build**:

| Metric | How It Is Measured | What It Pinpoints |
| :--- | :--- | :--- |
| **Process → `onCreate` / `main()`** | Native process start timestamp → entry start | Binary size, dyld/linker load time, static initializers, ObjC `+load` |
| **Core & App `__init` Time (Top 15 slowest)** | Per-module `__init_*` wall-clock timer (grouped by package) | Exact plugins/modules blocking pre-UI startup (e.g., `fonticon`, `canvas`, `rive`, `firebase`, `ngrx`) |
| **Asset / CSS Prep Time** | Timer around `extractAppFiles` & `prepare(cssAST)` | I/O or CSS selector indexing stalls |
| **Time to First Frame (TTFF)** | Native `CATransaction` / `Choreographer` / `reportFullyDrawn` first rendered frame | Blocking work before initial paint |
| **Time to Interactive (TTI)** | First frame + main thread idle window (no frame > 16ms for 500ms) + initial route rendered & responsive to synthetic tap | Eager DI constructors, synchronous `JSON.parse`, initial change detection storms |
| **Frame Pacing (Jank %)** | `CADisplayLink` / `FrameMetrics` during scripted scroll & tab switches | ListView recycling, heavy bindings, layout thrash |

#### Phase B — Pixel-to-Pixel + Layout-Tree Diffing (Not Just Blind Screenshots!)
Pure pixel diffs are noisy (anti-aliasing, clocks, network images, cursor blink) and tell you *that* something looks wrong without telling you *why*. `ns compile verify` should pair **two layers**:

1. **Visual Diff Layer:**
   - Deterministic simulator/emulator clock & status bar (`simctl status_bar override` / Android Demo Mode) + deterministic fixture/mock state (or identical logged-in snapshot).
   - Masked SSIM + perceptual pixel diff (`pixelmatch` / LAB ΔE) with automatic region-of-interest heatmaps saved as side-by-side PNG reports (Baseline | Compiled | Diff Heatmap).
2. **Native Layout-Tree & Computed-Style Diff Layer (The Game-Changer):**
   - Dump the live native view hierarchy (`UIView` recursive frame/bounds/constraints + NativeScript `ViewBase` `margin`, `padding`, `width`, `height`, `className`, `effectiveMargin*`, `effectivePadding*`, `fontSize`, `lineHeight` on iOS; `android.view.View` bounds + `ViewBase` style properties on Android) from **both** the V8 baseline and the compiled build at every flow step!
   - Match nodes by template path / `testID` / text / structural position and diff their exact bounding boxes (`Δx, Δy, Δw, Δh`) and computed style properties.
   - **Actionable output example:**
     ```text
     [LAYOUT MISMATCH] TodayScreen > GridLayout > Card[2] (testID="qod-card")
       Frame delta:  y: +0dp, height: -16dp, bottom-gap-to-next: expected 16dp, actual 0dp
       Style delta:  marginBottom: expected "16" (from class ".hk-card"), actual "0"
       Likely cause: dynamic [ngClass] reset className after static class="hk-card" was applied
     ```

#### Phase C — Compiler Auto-Detection, Auto-Fix, & User Advisory Loop
Once `ns compile verify` collects per-module init timings, TTI traces, and layout diffs, it can drive **three tiers of optimization**:

1. **Automatic Compiler-Level Optimizations (Zero User Code Changes):**
   - **Lazy Module Initialization (`__init_*` on demand):** Only run `__init_*` eagerly for modules that have side-effectful registrations needed at boot (Angular `@NgModule`/routes/root decorators, `Application.on(launch)`). Defer pure-constant, feature-route, and on-demand plugin modules (Charts, PDF, Rive, ExoPlayer, Speech, WebView, Paywall) until first symbol/class access (via Kotlin `lazy` / Swift `static let` / module init guards).
   - **Compile-Time CSS Pre-Resolution & Dead-Rule Pruning:** Pre-parse and pre-index selectors at compile time into compact native lookup tables (instead of re-parsing/indexing large CSS ASTs on the main thread at launch), and prune unused utility classes (e.g., unused Tailwind rules).
   - **Lazy / Incremental Android Asset Extraction:** Skip `extractAppFiles` when unchanged (stamp by APK `lastUpdateTime` / version hash) and extract non-launch assets off the main thread.
   - **Automatic Style/Binding Ordering Verification:** Use the layout-tree diff suite as a compiler CI gate across sample apps so spacing/margin regressions in `CoreBridge` or template codegen fail immediately.

2. **Compiler Auto-Fix / Profile-Guided Recompile (`--auto-optimize`):**
   - If `ns compile verify` detects a slow launch/TTI (> threshold or slower than V8 baseline), it uses the captured startup trace to generate a **startup profile** (`ns-compiled.profile.json`):
     - Automatically marks non-launch modules/plugins as deferred-init.
     - Automatically flags heavy components behind lazy routes or hidden tabs (`TabView` non-selected tabs) for deferred view/controller construction.
     - Re-runs `ns compile` + `verify` and reports the before/after delta (`Cold Launch: 2,840ms → 610ms (-78%)`, `TTI: 4,120ms → 980ms (-76%)`).

3. **Optional User-Code Advisory Suggestions (Helpful, Never Mandatory):**
   - When the bottleneck genuinely lives in app TypeScript (e.g., a root `@Injectable` constructor calling synchronous `JSON.parse` on a 500 KB cached blob, an eager `APP_INITIALIZER` blocking navigation, or a non-lazy root import of a 2 MB chart/video library), `ns compile verify` prints concrete, optional recommendations with exact file/line references and estimated ms savings:
     ```text
     [TTI ADVISORY] 310ms spent in SessionStorageService.<init> (session-storage.service.ts:35)
       - 4 synchronous ApplicationSettings + JSON.parse calls run before first paint.
       - Suggestion: lazily initialize `_relatedUsers` / `_pendingInvitations` on first read,
         or move non-critical cache hydration after first frame.

     [LAUNCH ADVISORY] 240ms spent initializing @nativescript/rive & @nativescript/canvas before first frame
       - Neither plugin is rendered on the initial route (`TodayComponent`).
       - Suggestion: import behind a lazy route or dynamic `import()` to defer native library load.
     ```

---

## 7. Recommended Execution Order After This Pass

1. **Compiler Cleanup Refactor (Short, High-Leverage):**
   - Introduce `DeclarationPlan` / `emittedTypeOf` in Kotlin (and align with Swift) to collapse the scattered type-reconstruction checks in `placement.ts`, `type-facts.ts`, and `builtins.ts`.
   - Unify JVM `@JvmName` clash detection into a single helper.
2. **Investigate & Fix iOS Card Spacing/Margin Discrepancies:**
   - Diff the live native view tree + computed `margin`/`padding`/`className` on HeyKiddo iOS (V8 vs compiled) for the affected cards — fix the root cause in `CoreBridge`/template codegen/CSS application.
3. **Build `ns compile verify` v1:**
   - Start with launch/TTI instrumentation + layout-tree/computed-style diff + masked screenshot diff on both iOS Simulator and Android Emulator.
   - Implement lazy module `__init_*` splitting + APK asset-extraction caching as the first automatic compiler launch/TTI wins, measured immediately on HeyKiddo.
