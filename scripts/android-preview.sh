#!/usr/bin/env bash
# Local preview only. The release APK produced by Expo uses a shared debug key.
# Sign this copy with a unique, local identity that stays out of the source tree.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[[ -d "$sdk/build-tools" ]] || { echo "Set ANDROID_HOME to the Android SDK." >&2; exit 1; }
bt="$(node -e 'const fs=require("fs"); console.log(fs.readdirSync(process.argv[1]).filter(s=>/^\d+\.\d+\.\d+$/.test(s)).sort((a,b)=>a.localeCompare(b,"en",{numeric:true})).pop()||"")' "$sdk/build-tools")"
tools="$sdk/build-tools/$bt"
[[ -x "$tools/apksigner" ]] || { echo "Android build-tools missing" >&2; exit 1; }
version="$(node -p "require('./package.json').version")"
export NODE_ENV=production
export ARGUS_ABIS=arm64-v8a
bash scripts/native.sh android
npx --no-install expo prebuild --platform android --no-install
(cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a --console=plain "$@")

mkdir -p "dist/android"
if [[ "${ARGUS_UNSIGNED_APK:-}" == 1 ]]; then
  input="$root/android/app/build/outputs/apk/release/app-release-unsigned.apk"
  "$tools/zipalign" -c -P 16 4 "$input"
  cp "$input" dist/android/unsigned.apk
  exit 0
fi
out="$root/dist/android/Argus-$version-arm64.apk"
input="$root/android/app/build/outputs/apk/release/app-release.apk"
private="${ARGUS_SIGNING_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/argus-mobile/.local-signing}/android"
key="$private/preview.p12"
password="$private/preview.pass"
umask 077
mkdir -p "$private"
if [[ ! -f "$key" ]]; then
  openssl rand -hex 32 > "$password"
  keytool -genkeypair -noprompt -keystore "$key" -storetype PKCS12 -storepass:file "$password" \
    -alias argus-preview -keyalg RSA -keysize 3072 -sigalg SHA256withRSA -validity 3650 \
    -dname "CN=Argus Local Preview"
fi
"$tools/apksigner" sign --ks "$key" --ks-key-alias argus-preview --ks-pass "file:$password" \
  --v4-signing-enabled false --out "$out" "$input"
"$tools/zipalign" -c -P 16 4 "$out"
"$tools/apksigner" verify --verbose --print-certs "$out"
echo "$out"
