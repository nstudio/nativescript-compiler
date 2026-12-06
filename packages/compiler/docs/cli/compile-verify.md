# ns compile verify

### Description

Builds both the JavaScript release and the compiled native release, runs both through the same interaction steps on an iOS simulator or Android emulator, compares screenshots pixel-by-pixel (with diff heatmaps, side-by-side panels, and connected-component mismatch regions), measures cold launch and time-to-interactive (TTI) metrics, and diagnoses startup regressions with optional `--auto-optimize`.

### Commands

Usage | Synopsis
---|---
General | `$ ns compile verify [ios|android] [--steps <verify.json>] [--out <Dir>] [--device <Id>] [--js-app <App>] [--compiled-app <App>] [--max-diff-percent <Pct>] [--channel-tolerance <0..255>] [--runs <N>] [--max-launch-ms <Ms>] [--max-tti-ms <Ms>] [--auto-optimize]`

### Options

* `--steps <Path>` - Path to a `verify.json` interaction script (defaults to `verify.json` in the project root if present).
* `--out <Dir>` - Directory for captured screenshots, diff heatmaps, side-by-side comparisons, and `report.json` (defaults to `platforms/compiled/verify`).
* `--device <Id>` - Target iOS simulator UDID or Android `adb` device serial.
* `--js-app <Path>` - Existing JavaScript release `.app` or `.apk` to skip rebuilding the JS release.
* `--compiled-app <Path>` - Existing compiled release `.app` or `.apk` to skip rebuilding the compiled release.
* `--tolerance <Pixels>` - Maximum differing pixel count per shot (default: `0` when `--max-diff-percent` is unset).
* `--max-diff-percent <Pct>` - Maximum differing pixel percentage per shot (`0..100`, e.g. `0.5`).
* `--channel-tolerance <0..255>` - Maximum per-channel RGB delta ignored as anti-aliasing/subpixel noise (default: `0`).
* `--runs <N>` - Number of cold-launch & TTI measurement runs per build (default: `2`; `0` skips perf timing).
* `--max-launch-ms <Ms>` - Maximum allowed compiled cold-launch time in milliseconds.
* `--max-tti-ms <Ms>` - Maximum allowed compiled time-to-interactive (TTI) in milliseconds.
* `--max-launch-regression-pct <Pct>` - Maximum allowed compiled cold-launch regression percentage vs JS baseline (default: `15`).
* `--max-tti-regression-pct <Pct>` - Maximum allowed compiled TTI regression percentage vs JS baseline (default: `15`).
* `--auto-optimize` - Automatically apply safe compiler startup optimizations (`ns-compiled.profile.json` deferred initializers), recompile, re-verify, and roll back if anything regresses.
* `--allow-core-mismatch` - Warn instead of failing when `@nativescript/core` differs from the kit version.
