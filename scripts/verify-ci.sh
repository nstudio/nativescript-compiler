#!/usr/bin/env bash
# Runs the exact local preflight matching .github/workflows/ci.yml and .github/workflows/publish.yml
# so compiler, adapter, docs, Swift kit SIL, Kotlin kit Gradle, and smoke diff regressions are caught
# locally before pushing or triggering a release.
#
# Usage:
#   npm run verify:ci             # full CI + publish kit gates (default)
#   npm run verify:ci -- --fast   # Linux CI checks + smoke diffs only (skip full kit regen)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

FAST=0
for arg in "$@"; do
  case "$arg" in
    --fast) FAST=1 ;;
    *) echo "Unknown argument: $arg" >&2; exit 2 ;;
  esac
done

# Resolve NS_CORE_REPO (same sibling fallback as the compiler)
if [[ -z "${NS_CORE_REPO:-}" ]]; then
  for candidate in \
    "$ROOT/core" \
    "$ROOT/../NativeScript" \
    "$ROOT/../../NativeScript/NativeScript"; do
    if [[ -d "$candidate/packages/core" ]]; then
      export NS_CORE_REPO="$(cd "$candidate" && pwd)"
      break
    fi
  done
fi
export NS_COMPILER_ADAPTERS="$ROOT/packages"

if [[ -n "${NS_CORE_REPO:-}" && -d "$NS_CORE_REPO/.git" ]]; then
  BEHIND=$(git -C "$NS_CORE_REPO" rev-list --count HEAD..origin/main 2>/dev/null || echo 0)
  if [[ "$BEHIND" != "0" ]]; then
    echo "WARNING: NS_CORE_REPO ($NS_CORE_REPO) is $BEHIND commit(s) behind origin/main."
    echo "         Run 'git -C \"$NS_CORE_REPO\" pull --ff-only origin main' to match CI/publish!"
  fi
fi

echo "==> [1/6] Typecheck compiler & adapters"
npm run typecheck

echo "==> [2/6] Layers, CLI extension, XML, and expression-parser parity"
npm run test:compiler
node packages/compiler/tests/xml-bindings-check.ts
node packages/compiler/tests/xml-contexts-check.ts

echo "==> [3/6] Backend parity, twins, runtime ops, semantics, docs & adapter tests"
node packages/compiler/tests/checks/twins.ts
node packages/compiler/tests/checks/runtime-ops.ts
node packages/compiler/tests/checks/no-text-matching.ts
node packages/compiler/tests/checks/both-backends.ts
node packages/compiler/tests/no-trap-check.ts --kotlin
node --test packages/compiler/tests/semantics/*.test.ts \
  packages/compiler/tests/verification/behavioral-equivalence.test.ts \
  packages/compiler/tests/mutation/selftest.test.ts \
  packages/compiler/tests/android-qualification.test.ts \
  packages/compiler/tests/ios-qualification.test.ts \
  packages/compiler/tests/issues-58-65.test.ts \
  packages/compiler/tests/issues-76-83.test.ts \
  packages/compiler/tests/issues-92-102.test.ts \
  packages/compiler/tests/issue-103-destructuring-parity.test.ts \
  packages/compiler/tests/preflight-eval-guard.test.ts
node --test packages/effect-ui/tests/*.test.ts \
  packages/vue/tests/vue.test.ts \
  packages/octane/tests/octane.test.ts \
  packages/react/tests/react.test.ts \
  packages/solid/tests/solid.test.ts
node packages/compiler/tests/bindings/run.ts
node packages/compiler/tests/worker-state/run.ts
node packages/compiler/tests/checks/docs.ts
node packages/compiler/tests/checks/api-consumer.ts
node packages/compiler/tests/diff/wtfjs.ts --check
node packages/compiler/tests/adapters/run.ts

echo "==> [4/6] Build compiler dist & adapters"
npm run build:compiler
for pkg in angular vue svelte react solid octane effect-ui; do
  node packages/compiler/bin/ns-compiled-adapter.js build "packages/${pkg}"
done

if [[ "$FAST" -eq 0 ]]; then
  if [[ -z "${NS_CORE_REPO:-}" ]]; then
    echo "ERROR: NS_CORE_REPO not found; set NS_CORE_REPO or pass --fast" >&2
    exit 1
  fi

  echo "==> [5/6] Generate Kotlin kit & Gradle compile smoke (ci.yml + publish.yml)"
  npm run kit:android -- --gradle

  if [[ "$(uname -s)" == "Darwin" ]]; then
    echo "==> [5b/6] Generate Swift kit & check through SIL (publish.yml)"
    npm run kit
    ios="$NS_CORE_REPO/dist/packages/core/platforms/ios"
    [[ -d "$ios" ]] || ios="$NS_CORE_REPO/packages/core/platforms/ios"
    kit="packages/compiler/kit-apple/Sources/NativeScriptKit"
    [[ -f "$ios/src/module.modulemap" ]] || { echo "ERROR: no $ios/src/module.modulemap" >&2; exit 1; }
    frameworks=()
    while IFS= read -r slice; do frameworks+=(-F "$slice"); done < <(find "$ios" -maxdepth 2 -type d -path '*.xcframework/ios-*-simulator' | sort)
    [[ "${#frameworks[@]}" -gt 0 ]] || { echo "ERROR: no simulator framework slice in $ios" >&2; exit 1; }
    check_sil() {
      local label=$1 coreDir=$2 files=() rc=0 errors log
      log="$(mktemp)"
      while IFS= read -r f; do files+=("$f"); done < <(find "$kit" -name '*.swift' -not -path "$kit/Core/*" | sort)
      while IFS= read -r f; do files+=("$f"); done < <(find "$coreDir" -maxdepth 1 -name '*.swift' | sort)
      echo "$label: checking ${#files[@]} files through SIL"
      xcrun swiftc -emit-sil -Onone -wmo -o /dev/null \
        -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -target arm64-apple-ios17.0-simulator \
        -swift-version 6 -default-isolation MainActor -enable-upcoming-feature InferIsolatedConformances \
        -module-name NativeScriptKit -parse-as-library -suppress-warnings \
        -I "$ios/src" "${frameworks[@]}" \
        "${files[@]}" >"$log" 2>&1 || rc=$?
      errors=$(grep -cE '^[^ ].*: error: ' "$log" || true)
      echo "$label: swiftc exit $rc, $errors error(s)"
      if [[ "$rc" -ne 0 || "$errors" -ne 0 ]]; then
        grep -E '^[^ ].*: error: ' "$log" | sort -u | head -100
        [[ "$errors" -ne 0 ]] || tail -20 "$log"
        rm -f "$log"
        exit 1
      fi
      rm -f "$log"
    }
    check_sil "NativeScriptKit" "$kit/Core"
    over="$(mktemp -d)"
    cp "$kit"/Core/*.swift "$over"/
    cp packages/compiler/kit-apple/Overlays/xml-free/Core/*.swift "$over"/
    check_sil "NativeScriptKit (XML-free overlay)" "$over"
    rm -rf "$over"
  fi
  node packages/compiler/tests/checks/core-kit-parity.ts
fi

echo "==> [6/6] Smoke diff suites & Test262 canary (Swift + Kotlin)"
if [[ "$(uname -s)" == "Darwin" ]]; then
  node packages/compiler/tests/diff/run.ts --set smoke --swift
fi
node packages/compiler/tests/diff/run.ts --set smoke --kotlin
if [[ "$(uname -s)" == "Darwin" ]]; then
  node packages/compiler/tests/test262/run.ts --canary
else
  node packages/compiler/tests/test262/run.ts --kotlin --canary
fi

echo "All local CI & publish gates passed!"
