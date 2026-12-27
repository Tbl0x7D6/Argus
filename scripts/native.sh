#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../modules/argus-ssh"
mod="$PWD"
cd rust
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
build() {
  # Source locations in panic messages can otherwise include the builder's
  # username. Encoded flags also support project paths containing spaces.
  local sep=$'\x1f' flags="${RUSTFLAGS:-}"
  flags="${CARGO_ENCODED_RUSTFLAGS:-${flags// /$sep}}"
  flags="${flags:+$flags$sep}--remap-path-prefix=$HOME=/builder"
  flags+="$sep--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo"
  flags+="$sep--remap-path-prefix=$mod=/argus-ssh"
  CARGO_ENCODED_RUSTFLAGS="$flags" cargo rustc --locked --release --target "$1" --lib --crate-type "$2"
}
case "${1:-}" in
  ios)
    export IPHONEOS_DEPLOYMENT_TARGET=16.4
    rustup target add aarch64-apple-ios aarch64-apple-ios-sim
    build aarch64-apple-ios-sim staticlib
    build aarch64-apple-ios staticlib
    out="$mod/ios/ArgusTransport.xcframework"
    staging="$(mktemp -d "$mod/ios/.argus-framework.XXXXXXXX")"
    trap 'rm -r "$staging"' EXIT
    xcodebuild -create-xcframework \
      -library "$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release/libargus_transport.a" -headers "$mod/ios/include" \
      -library "$CARGO_TARGET_DIR/aarch64-apple-ios/release/libargus_transport.a" -headers "$mod/ios/include" \
      -output "$staging/ArgusTransport.xcframework"
    if [[ -d "$out" ]]; then rm -r "$out"; fi
    mv "$staging/ArgusTransport.xcframework" "$out"
    ;;
  android)
    ndk="${ANDROID_NDK_HOME:-}"
    if [[ -z "$ndk" ]]; then
      sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
      [[ -d "$sdk/ndk" ]] || { echo "Install the Android NDK or set ANDROID_NDK_HOME." >&2; exit 1; }
      version="$(node -e 'const fs=require("fs"); console.log(fs.readdirSync(process.argv[1]).filter(s=>/^\d/.test(s)).sort((a,b)=>a.localeCompare(b,"en",{numeric:true})).pop()||"")' "$sdk/ndk")"
      ndk="$sdk/ndk/$version"
    fi
    [[ -d "$ndk/toolchains/llvm/prebuilt" ]] || { echo "Invalid NDK at $ndk" >&2; exit 1; }
    toolchain="$(find "$ndk/toolchains/llvm/prebuilt" -mindepth 1 -maxdepth 1 -type d | head -n 1)/bin"
    for abi in ${ARGUS_ABIS:-arm64-v8a x86_64}; do
      case "$abi" in
        arm64-v8a) target=aarch64-linux-android ;;
        x86_64) target=x86_64-linux-android ;;
        *) echo "Unsupported ABI $abi" >&2; exit 1 ;;
      esac
      rustup target add "$target"
      prefix="$(echo "$target" | tr '-' '_')"
      compiler="$toolchain/${target}24-clang"
      [[ -x "$compiler" ]] || { echo "Missing NDK compiler $compiler" >&2; exit 1; }
      export "CARGO_TARGET_$(echo "$prefix" | tr '[:lower:]' '[:upper:]')_LINKER=$compiler"
      export "CC_$prefix=$compiler" "AR_$prefix=$toolchain/llvm-ar"
      export RUSTFLAGS="-C link-arg=-Wl,-z,max-page-size=16384"
      build "$target" cdylib
      dest="$mod/android/src/main/jniLibs/$abi"
      mkdir -p "$dest"
      "$toolchain/llvm-strip" --strip-unneeded -o "$dest/libargus_transport.so" "$CARGO_TARGET_DIR/$target/release/libargus_transport.so"
    done
    ;;
  *) echo "Usage: bash scripts/native.sh ios|android" >&2; exit 2 ;;
esac
