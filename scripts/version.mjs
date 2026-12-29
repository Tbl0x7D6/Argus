// One release version for the app, both JS manifests, and the native library.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const { version } = json('package.json');
const { expo } = json('app.json');
const lock = json('package-lock.json');
const metadata = execFileSync('cargo', [
  'metadata',
  '--format-version=1',
  '--locked',
  '--no-deps',
  '--manifest-path',
  'modules/argus-ssh/rust/Cargo.toml',
]);
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(expo.version, version, 'app.json');
assert.equal(lock.version, version, 'package-lock.json');
assert.equal(lock.packages[''].version, version, 'package-lock.json root');
assert.equal(JSON.parse(metadata).packages[0].version, version, 'Cargo.toml');
console.log(version);
