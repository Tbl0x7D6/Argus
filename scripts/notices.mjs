// Run from a clean npm ci checkout. Keep build-time and optional entries in
// the inventory when they are pulled into a runtime dependency's subtree.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const read = (file) => readFileSync(file, 'utf8').trim();
const lock = JSON.parse(read('package-lock.json'));
const licenses = new Map();
const components = new Set();

function notice(id, body) {
  const text = body.replace(/\r\n/g, '\n').trim();
  if (!text) return;
  if (!licenses.has(text)) licenses.set(text, new Set());
  licenses.get(text).add(id);
}

function component(folder, manifest) {
  const id = manifest.name + ' ' + manifest.version;
  if (components.has(id)) return;
  components.add(id);
  const license = manifest.license;
  console.log(id + (license ? ' | ' + (license.type ?? license) : ''));
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !/^(licen[cs]e|notice|copying|copyright)([._-]|$)/i.test(entry.name))
      continue;
    notice(id, read(join(folder, entry.name)));
  }
}

console.log('Argus ' + lock.version + '\nThird-party software notices\n');
console.log(
  'Components vary by platform. This list includes indirect, optional and build dependencies.\n',
);
console.log(read('LICENSE'));
const openLess = read('src/core/openless.ts').match(/openLessLicense = `([^`]+)`/);
if (!openLess) throw new Error('Missing OpenLess license');
notice('OpenLess dictation presets', openLess[1]);

console.log('\nJavaScript and React Native\n');
for (const [path, entry] of Object.entries(lock.packages)) {
  const file = join(path, 'package.json');
  if (!path || entry.dev || !existsSync(file)) continue;
  component(path, JSON.parse(read(file)));
}

console.log('\nRust\n');
const rust = JSON.parse(
  execFileSync(
    'cargo',
    [
      'metadata',
      '--locked',
      '--format-version=1',
      '--filter-platform=aarch64-apple-ios',
      '--filter-platform=aarch64-linux-android',
      '--manifest-path',
      'modules/argus-ssh/rust/Cargo.toml',
    ],
    { maxBuffer: 16 << 20 },
  ),
);
for (const pkg of rust.packages) {
  if (pkg.source) component(dirname(pkg.manifest_path), pkg);
}

// RaTeX ships fonts alongside the renderer. Read their license notices from
// the same verified source archive the Markdown package pins at install time.
const ratex = JSON.parse(read('node_modules/react-native-enriched-markdown/ratex-version.json'));
const { url, sha256, prefix } = ratex.source;
const source = execFileSync('curl', ['-fsSL', '--retry', '3', url], { maxBuffer: 64 << 20 });
if (createHash('sha256').update(source).digest('hex') !== sha256)
  throw new Error('RaTeX source checksum mismatch');
for (const file of [
  'LICENSE',
  'THIRD_PARTY_NOTICES.txt',
  'licenses/KaTeX-fonts-NOTICE.txt',
  'licenses/SIL-OFL-1.1.txt',
]) {
  const body = execFileSync('tar', ['-xzOf', '-', prefix + '/' + file], { input: source });
  notice('RaTeX ' + ratex.tag + ' / ' + file, body.toString());
}

console.log('\nLicense texts and acknowledgements\n');
for (const [text, names] of licenses) {
  console.log('-'.repeat(72), '\n' + [...names].sort().join('\n') + '\n\n' + text + '\n');
}
