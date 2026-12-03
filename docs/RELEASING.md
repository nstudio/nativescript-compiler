# Releasing

A release publishes `@nstudio/nativescript-compiler` and its adapters (`-angular`, `-vue`, `-svelte`, `-react`, `-solid`, `-octane`, `-effect-ui`) at one version under a prerelease dist-tag (`alpha` or `next`). `latest` moves only after the local e2e gate below passes.

## 1. Publish

Run **Publish to npm (OIDC)** ([`publish.yml`](../.github/workflows/publish.yml)) from Actions, or:

```sh
gh workflow run publish.yml -f version=9.2.0-alpha.23 -f core_ref=<NativeScript/NativeScript SHA> \
  -f dist_tag=alpha -f scope=all -f dry_run=false
```

| Input | Meaning |
| --- | --- |
| `version` | Version for the compiler and every adapter |
| `core_ref` | NativeScript/NativeScript ref the kits are generated from. Pin a full SHA, not `main`, so the release can be reproduced |
| `dist_tag` | `alpha` or `next`. Don't publish straight to `latest` |
| `scope` | `all`, `compiler-only` or `adapters-only` |
| `dry_run` | Defaults to `true`, which builds, verifies and packs but publishes nothing |

Before anything is published, the `build-kits` job:

- builds `@nativescript/core` at `core_ref` (`nx run core:build`) and generates the Swift kit (`npm run kit`) and the Kotlin kit, then compiles the Kotlin kit with Gradle (`npm run kit:android -- --gradle`)
- checks the generated `NativeScriptKit` through SIL (`swiftc -emit-sil`) for the iOS Simulator, with and without the XML-free overlay
- runs the typechecks, `test:compiler`, the kit-index and kit-class-names checks, and `npm run build`

Wait for the run to finish (`gh run watch`), then confirm that every package is on npm at the new version:

```sh
for p in "" -angular -vue -svelte -react -solid -octane -effect-ui; do
  npm view --prefer-online "@nstudio/nativescript-compiler$p@9.2.0-alpha.23" version
done
```

## 2. Local gate before `latest`

Every item here must pass on both iOS and Android before `latest` moves.

1. Run `npm run e2e:local -- --compiler 9.2.0-alpha.23` ([`scripts/e2e-local.sh`](../scripts/e2e-local.sh)). It creates the `ns create --ts` and `--ng` template apps by default, compiles them with that version (`.github/scripts/e2e-app.sh`) and drives them with [`e2e/`](../e2e) on an iOS Simulator and an Android emulator. It uses a booted simulator and a running emulator when it finds them, and otherwise boots or starts one. Options: `--core <ver|tag>` and `--cli <ver|tag>` (both default to `next`), `--platforms ios|android|both`, `--templates <list|default|extra|all>` (defaults to `ts,ng`; optional on-demand coverage for `vue`, `svelte` [Svelte 5], `octane`, `solid`, `react` — never run by default), `--retries <n>`, and `--keep` to keep the temp dir. It prints a summary table and exits non-zero on any failure. The same check runs in CI as **E2E (on demand)** (`e2e.yml`), which also accepts an optional `templates` input (default `ts,ng`).
2. Build and launch **openjs-app** and **ns-effect-ui/apps/mobile** with that version on both platforms.
3. Move the tag on the compiler and on each adapter:

   ```sh
   for p in "" -angular -vue -svelte -react -solid -octane -effect-ui; do
     npm dist-tag add "@nstudio/nativescript-compiler$p@9.2.0-alpha.23" latest
   done
   ```

## Generating kits locally to match a release

`npm run kit` and `npm run kit:android` look for core in `$NS_CORE_REPO`, or in a sibling `../../NativeScript/NativeScript` checkout that may be stale. To generate the kits from the same core as a release's `core_ref`, take a snapshot of that ref:

```sh
npm run core:snapshot -- 5911fbe4740e816279bce2c34d2ee44bd677ad92     # a branch, tag or SHA
NS_CORE_REPO=~/.cache/ns-core-snapshots/<sha> npm run kit
NS_CORE_REPO=~/.cache/ns-core-snapshots/<sha> npm run kit:android -- --gradle
```

[`scripts/core-snapshot.mjs`](../scripts/core-snapshot.mjs) keeps a blob-less clone of NativeScript/NativeScript in `~/.cache/ns-core-snapshots/repo` and checks out `packages/core`, `packages/types-ios` and `packages/types-android` at the ref as a sparse worktree, so the kit manifests record the real commit. Instead of building core, it takes `dist/packages/core` from the published `@nativescript/core` whose version `packages/core/package.json` names, and it installs core's dependencies where the workflow's `npm ci` at core's root puts them, including the copy of `css-what` that the kit compiles. If that core version is not on npm, the script says so and prints how to build core. It prints the exact commands to run, takes `--out <dir>` to put the snapshot somewhere else, and reuses a complete snapshot of the same SHA.
