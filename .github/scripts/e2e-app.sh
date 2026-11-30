#!/usr/bin/env bash
# e2e-app.sh <ts|ng> <ios|android> <work dir>
# Creates the stock template app with the nativescript CLI, installs the compiler under test, compiles it with
# `ns compile`, and writes `path` (the .app or .apk) and `id` (its bundle id) to $GITHUB_OUTPUT.
# Reads COMPILER, CORE and NS_CLI (npm versions or dist-tags). Bash 3.2 compatible (macOS runners).
set -euo pipefail

template=$1
platform=$2
work=$3
case "$template" in
  ts) name=sample ;;
  ng) name=sampleng ;;
  *) echo "unknown template '$template'" >&2; exit 2 ;;
esac
case "$platform" in ios | android) ;; *) echo "unknown platform '$platform'" >&2; exit 2 ;; esac
: "${COMPILER:?}" "${CORE:?}" "${NS_CLI:?}"

mkdir -p "$work"
cd "$work"
log="$work/$name-$platform.log"

npx --yes "nativescript@$NS_CLI" create "$name" "--$template" --no-git > "$log" 2>&1 || { cat "$log"; exit 1; }
cd "$name"

dev=("nativescript@$NS_CLI" "@nstudio/nativescript-compiler@$COMPILER")
if [ "$template" = ng ]; then dev+=("@nstudio/nativescript-compiler-angular@$COMPILER"); fi
npm install --no-audit --no-fund "@nativescript/core@$CORE" >> "$log" 2>&1 || { tail -40 "$log"; exit 1; }
npm install --no-audit --no-fund -D "${dev[@]}" >> "$log" 2>&1 || { tail -40 "$log"; exit 1; }
{
  echo "installed:"
  node -p "['@nativescript/core','@nstudio/nativescript-compiler','nativescript'].map(p => p + '@' + require(p + '/package.json').version).join(', ')"
} | tee -a "$log"

id=$(node -e "const s=require('fs').readFileSync('nativescript.config.ts','utf8');const m=/id:\s*'([^']+)'/.exec(s);if(!m)process.exit(1);console.log(m[1])")

npx ns compile "$platform" >> "$log" 2>&1 || { tail -80 "$log"; exit 1; }

if [ "$platform" = ios ]; then
  path="$PWD/platforms/compiled/ios/build/Build/Products/Release-iphonesimulator/$name.app"
else
  path="$PWD/platforms/compiled/android/build/outputs/apk/release/$name-release.apk"
fi
[ -e "$path" ] || { echo "no build at $path" >&2; tail -40 "$log"; exit 1; }
echo "built $path ($id)"
echo "path=$path" >> "$GITHUB_OUTPUT"
echo "id=$id" >> "$GITHUB_OUTPUT"
