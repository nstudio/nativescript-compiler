# Changelog

All notable changes to `@nstudio/nativescript-compiler` and its framework adapters will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [9.2.3] - 2027-01-01

Architecture hardening, ECMA-262 conformance, async performance, and Swift/Kotlin codegen reliability release for `@nstudio/nativescript-compiler` and all 7 framework adapters.

Built with `NativeScriptKit` generated from `@nativescript/core@9.2.2`.

### Architecture & Codegen Hardening
- **Eradicated emitted-code text matching across all 132 Swift/Kotlin backend modules**: Replaced ad-hoc emitted-string regex and prefix/suffix checks with structured `CodeMarks` / `SwiftMarks`, `TrackedSubst` read tracking, lexical `trackThrows` / `inClosure` effect tracking, and structured receiver/target descriptors — guarded in CI by `packages/compiler/tests/checks/no-text-matching.ts` (0 failures across 132 modules).
- **Parenthesization-invariant marks (`CodeMarks.parens()`)**: Preserves helper, cast, and throwing marks across parenthesized expressions such as `(a && b) || c` on Kotlin and Swift.
- **Swift `try` placement & effect tracking**:
  - Propagated `jsUnwrap` / receiver throwing marks through `core-api`, `narrowing`, `calls`, `access`, `expressions`, `emitted-shape`, and `native/calls` so assignments with throwing receivers emit `try jsUnwrap(...).prop = rhs` rather than `= try rhs`.
  - Tracked receiver and argument throws inside native `withErrorOut` (`NSError**`) and `objcOnly` IIFEs.
  - Isolated closure throwing-effect tracking via `inClosure()` across function boxing/unboxing and adapters.

### Performance
- **Faster `async` / `await` on Kotlin & Swift**: Added await-free single-return `asyncResolve` fast path and lazy `JSAsync.onError` allocation (improving Kotlin `async-await` benchmark by ~1.58×).

### Conformance & Bug Fixes
- **ES262 runtime & compiler parity**: Hardened `Array`, `Function`, `DataView`, `TypedArray`, `ArrayBuffer`, `String`, `ToPrimitive`, `Error.prototype.toString`, `AggregateError`, and `RegExp.lastIndex` conformance across Swift and Kotlin.
- **Strict-TS real-world torture suite (`2475`–`2483`)**: Fixed `for-of` over inline array/Set literals bound to `JSNullish<T>`, `Object.assign(..., undefined)` + `JSNull` preservation in `jsRecordOf`/`jsRecordFrom`, narrowed `JSMatch` ternary conversion, heterogeneous `Error`-subclass arrays, `(anyObj as Shape).prop = v` routing through `jsSet` for `Object.freeze`/`seal`, generic `deepClone<T>`, cursor async pagination/generators, regex `.match()`, and nested `null`-spread patterns.
- **Build & CI reliability**: Made plugin cache git checkouts atomic, lowered shared global identifiers cleanly across backends, and verified end-to-end across multiple production Angular apps on iOS and Android.

## [9.2.2] - 2026-12-31

Re-release of `9.2.1` with Swift and Kotlin kits built against the official `@nativescript/core@9.2.2` (`9.2.2-core`) release tag.

Built with `NativeScriptKit` generated from `@nativescript/core@9.2.2`.

### Fixed
- **Core kit version alignment (`@nativescript/core@9.2.2`)**: `9.2.1` built kits against `NativeScript/NativeScript@main` after it had advanced to `9.2.3-next.0`, causing a core version mismatch check on apps using `@nativescript/core@9.2.2`. `9.2.2` rebuilds all kits against the `9.2.2-core` tag.
- **Release workflow guard**: `.github/workflows/publish.yml` now defaults `core_ref` to `latest` (auto-resolving `@nativescript/core@latest` to its `<version>-core` git tag) and refuses to publish a stable `latest` release against a prerelease `@nativescript/core` version.

## [9.2.1] - 2026-12-31

Performance, runtime conformance, and cross-backend parity release for `@nstudio/nativescript-compiler` and all 7 framework adapters.

Built with `NativeScriptKit` generated from `@nativescript/core@9.2.2`.

### Performance & Build Speed
- **Faster translation & native builds**: Cached per-file `ts.TypeChecker` lookups, parallelized Swift and Kotlin file translation across workers, and reduced redundant kit/adapter work during builds.
- **Angular template compaction**: Compacted generated Angular template bindings (`kitAttrs(...)` and deduplicated update paths) for smaller Swift/Kotlin output and faster native compilation.
- **Faster runtime JSON, DTOs & collections**:
  - Added fast paths in `JSON.parse` / `JSON.stringify` on both Swift and Kotlin runtimes.
  - Lowered eligible non-escaping immutable Swift DTOs to value-type `struct`s (Tier C), eliminating ARC traffic and heap allocations.
  - Optimized `JSMap` / `JSSet` lookups and iteration hot paths across both backends.

### Cross-Backend Parity & Bug Fixes
- **Runtime `instanceof Function` & `Object.create` prototype parity**:
  - `jsInstanceOfNamed(..., "Function")` now walks the prototype chain to `Function.prototype` on both Swift and Kotlin, fixing `fn instanceof Function`, `Promise.prototype.{then,catch} instanceof Function`, `Array.prototype.*.call(fn, ...)`, class constructors, and `Object.setPrototypeOf(fn, null)`.
  - `JSPrototypes.prototypeOf` now honors `o.jsPrototype` created by `Object.create(proto)` on both backends, and Swift's class prototype lookup skips Swift's internal root class (`_TtCs12_SwiftObject`).
- **Kotlin `instanceof FormData` & host callback reporting**: Lowered `instanceof FormData` (and other library/DOM classes without direct Kotlin types) to `jsInstanceOfNamed`, and split void Java/Android host override error reporting onto `jsReportHostCallback`.
- **Swift laundered arguments & detached method receivers**: Brought Swift `laundered.ts` into parity with Kotlin (`2456`, `2457`) and fixed detached method receiver binding (`1836`) on both Swift and Kotlin (`known-failures.json` reduced to 3 Swift / 1 Kotlin).

### Conformance & Release Operations
- **+263 ECMA-262 `tc39/test262` native passes (0 regressions)**:
  - **Swift**: **7,226 passing** (**+138**, **93.4%** accepted pass rate, 0 compile errors).
  - **Kotlin**: **7,401 passing** (**+125**, **94.3%** accepted pass rate, 0 compile errors; **100%** on Map and Set).
- **8/8 multi-framework live E2E verification**: Verified `vue`, `svelte`, `react`, and `solid` templates on iOS Simulator and Android Emulator (`--shrink` APKs at 2.3–2.5 MB).
- **CI & release automation**: Added npm CDN propagation wait before E2E runs in `.github/workflows/e2e.yml` and `--changelog` automation in `scripts/generate-changelog.mjs`.

## [9.2.0] - 2026-12-30

First general availability (GA) release of `@nstudio/nativescript-compiler` and its 7 framework adapters, compiling NativeScript apps (TypeScript, `@nativescript/core`, framework templates, and plugins) directly to native **Swift** (iOS) and **Kotlin** (Android) with **no JavaScript runtime** in the release binary.

Built with `NativeScriptKit` generated from `@nativescript/core@9.2.2`.

### Packages

| Package | Description |
| --- | --- |
| `@nstudio/nativescript-compiler` | NativeScript CLI extension (`ns compile ios\|android\|verify\|retrace\|doctor`), Swift/Kotlin compiler, runtime kits, and public APIs |
| `@nstudio/nativescript-compiler-angular` | Angular 22 adapter (templates, signals, DI, routing, forms, NgRx/RxJS interop) |
| `@nstudio/nativescript-compiler-vue` | Vue 3 SFC adapter (`<script setup>`, reactivity, slots) |
| `@nstudio/nativescript-compiler-svelte` | Svelte 4 & Svelte 5 runes adapter |
| `@nstudio/nativescript-compiler-react` | React TSX adapter (hooks, reconciler) |
| `@nstudio/nativescript-compiler-solid` | Solid JSX adapter (signals, effects, control flow) |
| `@nstudio/nativescript-compiler-octane` | Octane adapter |
| `@nstudio/nativescript-compiler-effect-ui` | Effect UI (`@effect/ui` + Effect v4) adapter |

### Highlights

#### Compiler & Native Code Generation
- **Engine-free Swift & Kotlin AOT compilation**: Compiles TypeScript application code, `@nativescript/core`, framework templates, and supported npm/native plugins directly to native Swift (Xcode) and Kotlin (Gradle) binaries with 1:1 typed native platform API calls (`@nativescript/types-ios`, `@nativescript/types-android`).
- **Whole-program semantic front & shape escape analysis**: Shared semantic analysis across both backends tracks value representations, `null`/`undefined` distinctions (`JSNullish<T>`), and object-shape escape sets — lowering non-escaping shapes to plain native DTOs (no `JSDynamic` witness tables) and stripping unused dynamic glue from lean `JSDynamic` shapes.
- **Scalable native output & build performance**:
  - Shards large Kotlin `__Objects_0..N.kt` files and hoists deduplicated key lists (`__jsKeys_N`) to keep `kotlinc` memory and compile times bounded on large enterprise apps.
  - Builds iOS simulator targets for host architecture with ThinLTO for ~40% faster simulator builds and ~50% smaller simulator binaries.
  - Coalesces Swift `#sourceLocation` directives (~35% reduction while preserving exact DWARF line mapping) and tightens Swift `try` / `#UnnecessaryEffectMarker` warnings (~45–48% warning reduction).
- **Opt-in Android R8 release shrinking (`--shrink`)**: Pass `--shrink` to `ns compile android` (or set `android.release.shrinkApp: true` in `nativescript.config.ts`) to enable full R8 shrinking across both the kit and compiled app code (~11–31% DEX reduction on real-world apps).
- **TypeScript source-mapped crash traces**: Emits `#sourceLocation` (iOS DWARF `.dSYM`) and line-mapped Kotlin stack frames so Xcode, TestFlight `.ips`, Play Console, Crashlytics, and Sentry crashes resolve back to original `.ts` files and lines via `ns compile retrace`.

#### CLI & Verification Workflow
- **`ns compile ios` / `ns compile android`**: Full native compile, build, sign, and `--run` workflow with automatic framework adapter detection and `@nativescript/core` version parity checks.
- **`ns compile doctor`**: Verifies Node, NativeScript CLI, Xcode / Android SDK toolchains, kit/core version parity, framework adapters, and plugins.
- **`ns compile verify`**: Automated visual, layout, accessibility, behavioral, and launch-time parity comparison between compiled and JS releases.
- **`ns compile retrace`**: Symbolicates stripped iOS `.ips` / stack traces against `.xcarchive` / `.dSYM` bundles back to original TypeScript source lines.

#### Conformance & Qualification
- **Differential Node.js (V8) parity**: **99.6%** Swift and **99.8%** Kotlin runnable parity across 1,100+ typed TypeScript cases, **100%** (`54/54`) runnable `wtfjs` edge cases, and **0** decision-parity divergences across 11M+ shared-front decisions.
- **ECMA-262 `tc39/test262` native conformance**: Sharded nightly Test262 suite passing **6,455+ Swift** and **6,681+ Kotlin** official conformance tests natively with zero crashes or timeouts.
- **14/14 End-to-End template matrix**: All 7 framework templates (`ts`, `ng`, `vue`, `svelte`, `octane`, `solid`, `react`) compiled, launched, and verified on both iOS Simulator and Android Emulator.
- **Production app qualification**: Verified end-to-end across multiple production apps on both iOS and Android (`--shrink`).

[9.2.2]: https://github.com/nstudio/nativescript-compiler/compare/v9.2.1...v9.2.2
[9.2.1]: https://github.com/nstudio/nativescript-compiler/compare/v9.2.0...v9.2.1
[9.2.0]: https://github.com/nstudio/nativescript-compiler/releases/tag/v9.2.0
