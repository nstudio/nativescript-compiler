# Changelog

All notable changes to `@nstudio/nativescript-compiler` and its framework adapters will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
- **Production app qualification**: Verified end-to-end across `openjs-app`, `ns-duo-guitar`, `ns-myfender`, and `heykiddo-talk-angular` on both iOS and Android (`--shrink`).

[9.2.0]: https://github.com/nstudio/nativescript-compiler/releases/tag/v9.2.0
