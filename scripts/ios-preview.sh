#!/usr/bin/env bash
# Build a self-contained Apple silicon simulator app and/or an unsigned device
# package. Never select an Apple ID or change provisioning profiles here.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
platform="${1:-both}"
case "$platform" in
  both|simulator|device) ;;
  *) echo "Usage: npm run preview:ios -- [both|simulator|device]" >&2; exit 2 ;;
esac
for exe in xcodebuild pod ditto zip unzip; do
  command -v "$exe" >/dev/null || { echo "Missing $exe" >&2; exit 1; }
done
export NODE_ENV=production
version="$(node -p "require('./package.json').version")"
bash scripts/native.sh ios
npx --no-install expo prebuild --platform ios --no-install
(cd ios && pod install)
out="$root/dist/ios"
mkdir -p "$out"
work="$(mktemp -d "${TMPDIR:-/tmp}/argus-build.XXXXXXXX")"
trap 'rm -r "$work"' EXIT
# Native assertions and Hermes debug tables can include absolute source paths
# even after stripping the executable. Keep the compiler paired with the pod.
flags='$(inherited)'
for source in "$root" "$(pwd -P)" "${root#/private}"; do
  flags+=" \"-ffile-prefix-map=$source=/src\""
done
cat > "$work/hermesc" <<'EOF'
#!/bin/bash
exec "$PODS_ROOT/hermes-engine/destroot/bin/hermesc" -g0 "$@"
EOF
chmod +x "$work/hermesc"
check_plist() {
  local value
  value="$(plutil -extract "$1" raw -o - "$app/Info.plist")"
  [[ "$value" == "$2" ]] || { echo "Unexpected $1 in $app: $value (expected $2)" >&2; exit 1; }
}
build() {
  local sdk="$1" destination="$2"
  shift 2
  xcodebuild -workspace ios/Argus.xcworkspace -scheme Argus -sdk "$sdk" \
    -destination "generic/platform=$destination" -derivedDataPath "$work/$sdk" \
    -configuration Release -jobs "${ARGUS_XCODE_JOBS:-4}" ONLY_ACTIVE_ARCH=YES ARCHS=arm64 \
    COMPILER_INDEX_STORE_ENABLE=NO DEBUG_INFORMATION_FORMAT=none GCC_GENERATE_DEBUGGING_SYMBOLS=NO \
    "OTHER_CFLAGS=$flags" "OTHER_CPLUSPLUSFLAGS=$flags" "HERMES_CLI_PATH=$work/hermesc" \
    "$@" build
  app="$work/$sdk/Build/Products/Release-$sdk/Argus.app"
  test -s "$app/main.jsbundle"
  test -x "$app/Argus"
  check_plist DTPlatformName "$sdk"
  check_plist CFBundleIdentifier "$(node -p "require('./app.json').expo.ios.bundleIdentifier")"
  check_plist CFBundleShortVersionString "$version"
  check_plist CFBundleVersion "$(node -p "require('./app.json').expo.ios.buildNumber")"

  # Expo builds this framework with a nested xcodebuild, outside our flags.
  # Drop its absolute debug paths while preserving runtime symbols.
  local jsi="$app/Frameworks/ExpoModulesJSI.framework"
  if [[ -f "$jsi/ExpoModulesJSI" ]]; then
    xcrun strip -S "$jsi/ExpoModulesJSI"
    if [[ "$sdk" == iphonesimulator ]]; then
      codesign --force --sign - "$jsi"
      codesign --force --sign - --preserve-metadata=entitlements "$app"
    fi
  fi
}
if [[ "$platform" != device ]]; then
  build iphonesimulator 'iOS Simulator'
  codesign --verify --deep --strict "$app"
  archive="Argus-$version-simulator-arm64.zip"
  ditto -c -k --keepParent "$app" "$work/$archive"
  unzip -tq "$work/$archive"
  mv "$work/$archive" "$out/$archive"
  echo "$out/$archive"
  rm -r "$work/iphonesimulator"
fi
if [[ "$platform" != simulator ]]; then
  build iphoneos 'iOS' CODE_SIGNING_ALLOWED=NO
  # Static libraries can leave local source paths in the unsigned device binary.
  xcrun strip -S -x "$app/Argus"
  archive="Argus-$version-unsigned.ipa"
  mkdir "$work/Payload"
  mv "$app" "$work/Payload/"
  (cd "$work" && COPYFILE_DISABLE=1 zip -q -ry "$archive" Payload)
  unzip -tq "$work/$archive"
  mv "$work/$archive" "$out/$archive"
  echo "$out/$archive (requires signing before installation)"
fi
