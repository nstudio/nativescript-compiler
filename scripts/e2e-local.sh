#!/usr/bin/env bash
# e2e-local.sh [--compiler <ver|tag> | --packed <dir>] [--core <ver|tag>] [--cli <ver|tag>] [--platforms ios|android|both]
#              [--templates <list|default|extra|all>] [--retries <n>] [--keep]
# The on-demand E2E workflow (.github/workflows/e2e.yml) on this Mac: creates the template apps (ts and ng by default;
# optional on-demand: vue, svelte, octane, solid, react), compiles each with the published compiler
# (.github/scripts/e2e-app.sh), and drives them with e2e on an iOS Simulator and an Android emulator. Run it against
# a version before moving the `latest` dist-tag to it.
#
# Devices: $E2E_IOS_DEVICE / $E2E_ANDROID_DEVICE when set, else a booted iPhone simulator (or the newest iPhone Pro on
# the newest iOS runtime, booted) and a running emulator (or the first AVD, started). Only the template apps
# (org.nativescript.sample, org.nativescript.sampleng) are installed; nothing is uninstalled.
# Works in a temp dir, removed afterwards unless --keep is given or something failed.
# Bash 3.2 compatible (macOS /bin/bash).
set -euo pipefail

compiler=latest
packed=""
core=latest
cli=latest
platforms=both
templates=ts,ng
retries=0
keep=0
usage() { sed -n '2,3p' "$0" | sed 's/^# \{0,1\}//'; }
while [ $# -gt 0 ]; do
  case "$1" in
    --compiler) compiler=$2; shift 2 ;;
    --packed) packed=$2; shift 2 ;;
    --core) core=$2; shift 2 ;;
    --cli) cli=$2; shift 2 ;;
    --platforms) platforms=$2; shift 2 ;;
    --templates) templates=$2; shift 2 ;;
    --retries) retries=$2; shift 2 ;;
    --keep) keep=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) echo "unknown option '$1'" >&2; usage >&2; exit 2 ;;
  esac
done
case "$platforms" in
  both) platform_list="ios android" ;;
  ios | android) platform_list=$platforms ;;
  *) echo "--platforms must be ios, android or both" >&2; exit 2 ;;
esac
case "$templates" in
  default) templates="ts,ng" ;;
  extra) templates="vue,svelte,octane,solid,react" ;;
  all) templates="ts,ng,vue,svelte,octane,solid,react" ;;
esac
template_list=""
IFS=',' read -r -a raw_templates <<< "$templates"
for t in "${raw_templates[@]}"; do
  t=$(printf '%s' "$t" | tr -d '[:space:]')
  [ -n "$t" ] || continue
  case "$t" in
    ts | ng | vue | svelte | octane | solid | react)
      template_list="${template_list:+$template_list }$t"
      ;;
    *) echo "unknown template '$t' (expected ts, ng, vue, svelte, octane, solid, react, default, extra, or all)" >&2; exit 2 ;;
  esac
done
[ -n "$template_list" ] || { echo "--templates must select at least one template" >&2; exit 2; }

repo=$(cd "$(dirname "$0")/.." && pwd)
pause() { perl -e 'select(undef, undef, undef, $ARGV[0])' "$1"; }
say() { printf '\n== %s\n' "$*"; }

# Concrete versions, so a dist-tag moving mid-run cannot mix builds.
resolve() { # resolve <package> <version|tag>
  local v
  v=$(npm view --prefer-online "$1@$2" version 2>/dev/null | tail -n 1 | sed "s/.*'\(.*\)'.*/\1/") || true
  [ -n "$v" ] || { echo "$1@$2 is not on npm" >&2; exit 1; }
  echo "$v"
}
CORE=$(resolve @nativescript/core "$core")
NS_CLI=$(resolve nativescript "$cli")
PACKED_DIR=""
if [ -n "$packed" ]; then
  PACKED_DIR=$(cd "$packed" && pwd)
  compiler_tgz=$(ls -t "$PACKED_DIR"/nstudio-nativescript-compiler-[0-9]*.tgz 2>/dev/null | head -n 1)
  [ -n "$compiler_tgz" ] || { echo "no compiler tarball in $PACKED_DIR" >&2; exit 1; }
  COMPILER=$(basename "$compiler_tgz" .tgz | sed 's/^nstudio-nativescript-compiler-//')
  for t in $template_list; do
    adapter_slug=""
    case "$t" in
      ng) adapter_slug=angular ;;
      vue | svelte | octane | solid | react) adapter_slug=$t ;;
    esac
    if [ -n "$adapter_slug" ]; then
      adapter_tgz=$(ls -t "$PACKED_DIR"/nstudio-nativescript-compiler-"$adapter_slug"-[0-9]*.tgz 2>/dev/null | head -n 1)
      [ -n "$adapter_tgz" ] || { echo "no $adapter_slug adapter tarball in $PACKED_DIR" >&2; exit 1; }
    fi
  done
else
  COMPILER=$(resolve @nstudio/nativescript-compiler "$compiler")
  for t in $template_list; do
    case "$t" in
      ng) resolve @nstudio/nativescript-compiler-angular "$COMPILER" > /dev/null ;;
      vue) resolve @nstudio/nativescript-compiler-vue "$COMPILER" > /dev/null ;;
      svelte) resolve @nstudio/nativescript-compiler-svelte "$COMPILER" > /dev/null ;;
      octane) resolve @nstudio/nativescript-compiler-octane "$COMPILER" > /dev/null ;;
      solid) resolve @nstudio/nativescript-compiler-solid "$COMPILER" > /dev/null ;;
      react) resolve @nstudio/nativescript-compiler-react "$COMPILER" > /dev/null ;;
    esac
  done
fi
export COMPILER CORE NS_CLI PACKED_DIR

tmp=${TMPDIR:-/tmp}
work=$(mktemp -d "${tmp%/}/ns-e2e-local.XXXXXX")
failed=0
cleanup() {
  if [ "$keep" = 1 ] || [ "$failed" != 0 ]; then echo "kept $work"; else rm -rf "$work"; fi
}
trap cleanup EXIT
say "@nstudio/nativescript-compiler@$COMPILER, @nativescript/core@$CORE, nativescript@$NS_CLI ($platform_list; templates: $template_list) in $work"

json_field() { # json_field <js expression over `d`>: reads JSON on stdin
  node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));const v=($1);if(v==null||v==='')process.exit(1);console.log(v)"
}

ios_device() {
  if [ -n "${E2E_IOS_DEVICE:-}" ]; then echo "$E2E_IOS_DEVICE"; return; fi
  local udid runtime devtype
  udid=$(xcrun simctl list devices booted -j | json_field "Object.values(d.devices).flat().filter(x=>x.state==='Booted'&&/^iPhone/.test(x.name)).map(x=>x.udid)[0]") || true
  if [ -n "$udid" ]; then echo "$udid"; return; fi
  # The newest runtime that supports an iPhone Pro (a runtime only creates the device types it lists, and a new
  # runtime may list none), its newest Pro; else any iPhone on the newest runtime. simctl's order is not by model.
  local pick
  pick=$(xcrun simctl list runtimes ios -j | json_field "(() => {
    const rts = d.runtimes.filter(x => x.isAvailable && x.platform === 'iOS');
    const pro = (r) => (r.supportedDeviceTypes || []).map(t => ({ t, n: +((/^iPhone (\d+) Pro$/.exec(t.name) || [])[1] || 0) })).filter(x => x.n).sort((a, b) => a.n - b.n).map(x => x.t.identifier).pop();
    for (const r of rts.slice().reverse()) { const t = pro(r); if (t) return r.identifier + ' ' + t; }
    const r = rts[rts.length - 1]; const t = r && (r.supportedDeviceTypes || []).filter(t => /^iPhone/.test(t.name)).map(t => t.identifier).pop();
    return t ? r.identifier + ' ' + t : '';
  })()") || { echo "no available iOS simulator runtime with an iPhone (Xcode > Settings > Components)" >&2; return 1; }
  runtime=${pick%% *}
  devtype=${pick##* }
  udid=$(xcrun simctl list devices -j | json_field "(d.devices['$runtime']||[]).filter(x=>x.isAvailable&&x.deviceTypeIdentifier==='$devtype').map(x=>x.udid)[0]") ||
    udid=$(xcrun simctl create e2e-local "$devtype" "$runtime")
  echo "booting simulator $udid ($devtype, $runtime)" >&2
  xcrun simctl boot "$udid" >&2 || true
  xcrun simctl bootstatus "$udid" -b >&2
  echo "$udid"
}

android_device() {
  if [ -n "${E2E_ANDROID_DEVICE:-}" ]; then echo "$E2E_ANDROID_DEVICE"; return; fi
  command -v adb > /dev/null || { echo "adb not on PATH (add \$ANDROID_HOME/platform-tools)" >&2; return 1; }
  local serial avd emulator_bin waited=0
  serial=$(adb devices | awk '$2 == "device" && $1 ~ /^emulator-/ { print $1; exit }')
  if [ -n "$serial" ]; then echo "$serial"; return; fi
  emulator_bin=$(command -v emulator || echo "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}/emulator/emulator")
  [ -x "$emulator_bin" ] || { echo "no running emulator and no emulator binary: start one from Android Studio's Device Manager" >&2; return 1; }
  avd=$("$emulator_bin" -list-avds 2> /dev/null | head -n 1)
  [ -n "$avd" ] || { echo "no running emulator and no AVD: create one in Android Studio's Device Manager (API 36)" >&2; return 1; }
  echo "starting emulator $avd (log: $work/emulator.log)" >&2
  "$emulator_bin" -avd "$avd" -no-snapshot-save > "$work/emulator.log" 2>&1 &
  until [ -n "$serial" ] && [ "$(adb -s "$serial" shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" = 1 ]; do
    waited=$((waited + 2))
    [ "$waited" -lt 300 ] || { echo "emulator $avd did not boot in 300 s" >&2; return 1; }
    pause 2
    serial=$(adb devices | awk '$2 == "device" && $1 ~ /^emulator-/ { print $1; exit }')
  done
  echo "$serial"
}

say "installing e2e"
(cd "$repo/e2e" && npm ci --no-audit --no-fund > "$work/e2e-install.log" 2>&1) || { tail -40 "$work/e2e-install.log"; exit 1; }

results=()
for platform in $platform_list; do
  say "$platform device"
  if [ "$platform" = ios ]; then device=$(ios_device) || device=""; else device=$(android_device) || device=""; fi
  for template in $template_list; do
    if [ -z "$device" ]; then
      results+=("$template|$platform|-|no device")
      failed=1
      continue
    fi
    say "$template template on $platform ($device): build"
    out="$work/$template-$platform.out"
    : > "$out"
    if ! GITHUB_OUTPUT="$out" bash "$repo/.github/scripts/e2e-app.sh" "$template" "$platform" "$work/apps-$platform"; then
      results+=("$template|$platform|$device|build failed (log: $work/apps-$platform/*.log)")
      failed=1
      continue
    fi
    app_path=$(sed -n 's/^path=//p' "$out" | tail -n 1)
    app_id=$(sed -n 's/^id=//p' "$out" | tail -n 1)
    say "$template template on $platform ($device): e2e"
    if (
      cd "$repo/e2e"
      export E2E_APP_PATH="$app_path" E2E_APP_ID="$app_id"
      if [ "$platform" = ios ]; then export E2E_IOS_DEVICE="$device"; else export E2E_ANDROID_DEVICE="$device"; fi
      npx e2e run --target "$platform" --tag "$template" --reporter list --retries "$retries" --output ".e2e/local-$template-$platform"
    ); then
      results+=("$template|$platform|$device|passed")
    else
      results+=("$template|$platform|$device|FAILED (results: e2e/.e2e/local-$template-$platform)")
      failed=1
    fi
  done
done

say "summary: @nstudio/nativescript-compiler@$COMPILER, @nativescript/core@$CORE, nativescript@$NS_CLI"
printf '%-9s %-8s %-38s %s\n' template platform device result
for row in "${results[@]}"; do
  IFS='|' read -r t p d r <<< "$row"
  printf '%-9s %-8s %-38s %s\n' "$t" "$p" "$d" "$r"
done
exit "$failed"
