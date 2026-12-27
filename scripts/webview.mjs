// react-native-webview 14.0.1 only implements mediaCapturePermissionGrantType
// on iOS. On Android, a page could otherwise inherit the app's dictation grant.
// Deny at the native permission boundary, including subframes and redirects.
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL(
  '../node_modules/react-native-webview/android/src/main/java/com/reactnativecommunity/webview/RNCWebChromeClient.java',
  import.meta.url,
);
const source = readFileSync(file, 'utf8');
const permission = 'androidPermission = Manifest.permission.RECORD_AUDIO;';
const deny = 'request.deny(); return; // Argus: microphone access is native-only.';
const patched = source.replace(permission, deny);
if (
  !patched.includes(deny) ||
  patched.includes(permission) ||
  !/if \(requestedResource\.equals\(PermissionRequest\.RESOURCE_AUDIO_CAPTURE\)\) \{\s*request\.deny\(\); return;/.test(
    patched,
  )
) {
  throw new Error(
    'Review Android WebView microphone restrictions before upgrading the dependency.',
  );
}
if (patched !== source) writeFileSync(file, patched);
