import test from 'node:test';
import assert from 'node:assert/strict';
import {
  login,
  parseEndpoint,
  remotePath,
  endpoint,
  type Credential,
  type Host,
} from '../src/core/hosts';

import { vault } from './vault';

const host: Host = {
  id: '1',
  user: 'dev',
  host: 'atlas.example.org',
  port: 22,
  label: 'Atlas',
  auth: 'password',
  fingerprint: 'SHA256:abc',
};
const password: Credential = { kind: 'password', value: 'local-test-credential' };
test('side tool receipts are bounded and do not follow a host change or removal', async () => {
  const { hosts } = vault();
  await hosts.save(host, false);
  const edit = hosts.sideInputs(host);
  await edit((entries) => {
    for (let i = 0; i < 40; i++)
      entries.push({ thread: String(i), clientId: String(i), calls: ['示例'.repeat(8)] });
  });
  const recent = await edit((entries) => entries);
  assert(recent.length > 0 && recent.length < 40 && recent.at(-1)?.thread === '39');
  assert(recent.every((entry) => entry.calls.length === 1));
  const moved = { ...host, fingerprint: 'SHA256:new' };
  await hosts.save(moved, false);
  await assert.rejects(edit((entries) => entries));
  assert.deepEqual(await hosts.sideInputs(moved)((entries) => entries), []);
  await hosts.sideInputs(moved)((entries) => entries.push(recent[0]!));
  await hosts.remove(moved.id);
  await hosts.save(moved, false);
  assert.deepEqual(await hosts.sideInputs(moved)((entries) => entries), []);
});

test('SSH endpoint parser supports IPv6 and blocks option, path and password fragments', () => {
  assert.deepEqual(parseEndpoint('ssh://dev@ATLAS.example.org:2202/'), {
    user: 'dev',
    host: 'atlas.example.org',
    port: 2202,
  });
  assert.equal(
    endpoint({ ...host, ...parseEndpoint('dev@[2001:db8::a]:10022') }),
    'dev@[2001:db8::a]:10022',
  );
  assert.equal(endpoint(host), 'dev@atlas.example.org');
  for (const address of [
    'host',
    'dev@-o',
    'a:p@server',
    'a@h:65536',
    'x@y:0',
    'x@y/z',
    'x@y;z',
    'x@z -p 22',
    'a@b\n@c',
    'a@a@b',
    'a@::1',
  ]) {
    assert.throws(() => parseEndpoint(address), address);
  }
  assert.equal(remotePath(" /work/it's here "), "/work/it's here");
  assert.equal(remotePath('  '), undefined);
  assert.throws(() => remotePath('~/x'));
  assert.throws(() => remotePath('/project\nwhoami'));
  assert.throws(() => login({ ...host, fingerprint: undefined }, password));
  assert.throws(() => login(host, { kind: 'key', value: 'secret' }));
  assert.equal(login(host, password).credential, password);
});

test('a saved credential is bound to the exact verified endpoint, account, host ID and auth method', async () => {
  const { hosts } = vault();
  const [stored] = await hosts.save(host, true, password);
  assert(stored?.secret);
  assert.deepEqual(await hosts.getCredential(stored), password);
  for (const change of [
    { port: 2202 },
    { user: 'other' },
    { host: 'different' },
    { fingerprint: 'SHA256:xyz' },
    { auth: 'key' as const },
    { id: '2' },
  ]) {
    assert.equal(await hosts.getCredential({ ...stored, ...change }), undefined);
  }
  const [renamed] = await hosts.save({ ...stored, label: '新名称' }, true);
  assert.deepEqual(await hosts.getCredential(renamed!), password);
  const [moved] = await hosts.save({ ...renamed!, host: 'different' }, true);
  assert.equal(moved!.secret, undefined);
  assert.equal(await hosts.getCredential(moved!), undefined);
});

test('multi-byte encrypted key chunks remain readable after a failed manifest write; disabling storage removes them', async () => {
  const { hosts, values, blockWrites } = vault();
  const key: Credential = {
    kind: 'key',
    value: '鍵'.repeat(13000) + '😀'.repeat(300),
    passphrase: '密碼',
  };
  const profile = { ...host, auth: 'key' as const };
  const [stored] = await hosts.save(profile, true, key);
  assert.deepEqual(await hosts.getCredential(stored!), key);
  const before = new Map(values);
  blockWrites();
  await assert.rejects(
    hosts.save(profile, true, { ...key, value: 'replacement' }),
    /storage unavailable/,
  );
  assert.deepEqual(values, before);
  assert.deepEqual(await hosts.getCredential((await hosts.list())[0]!), key);
  const fresh = vault();
  await fresh.hosts.save(profile, true, key);
  await fresh.hosts.save(profile, false, key);
  assert.equal((await fresh.hosts.list())[0]?.secret, undefined);
  assert(
    ![...fresh.values.values()].some((value) => value.includes('鍵') || value.includes('密碼')),
  );
});

test('concurrent host changes neither lose profiles nor leak credentials through arbitrary metadata', async () => {
  const { hosts, values } = vault();
  const extra = { ...host, unwanted: password.value };
  await Promise.all([
    hosts.save(extra, false, password),
    hosts.save({ ...host, id: '2' }, false, password),
  ]);
  assert.equal((await hosts.list()).length, 2);
  assert(![...values.values()].join('').includes(password.value));
  await hosts.save(host, true, password);
  await hosts.remove(host.id);
  assert.deepEqual(
    (await hosts.list()).map((item) => item.id),
    ['2'],
  );
  assert(![...values.values()].join('').includes(password.value));
});

test('offline catalog preferences and identical thread IDs stay scoped to one verified connection', async () => {
  const { hosts, values } = vault();
  const source = { provider: 'alpha', path: '/远端/项目 models.json' };
  const profile: Host = {
    ...host,
    fingerprint: undefined,
    models: {
      catalogs: [source],
      model: { ...source, model: 'same' },
      effort: 'max',
      permission: 'read',
      sidePermission: 'workspace',
    },
  };
  const other: Host = {
    ...host,
    id: '2',
    host: 'bravo.example.org',
    models: {
      catalogs: [{ ...source, provider: 'other' }],
      permission: 'workspace',
      sidePermission: 'read',
    },
  };
  await Promise.all([hosts.save(profile, false), hosts.save(other, false)]);
  const [first, second] = await hosts.save(
    { ...profile, fingerprint: host.fingerprint },
    true,
    password,
  );
  assert.deepEqual(first?.models, profile.models);
  assert.deepEqual(second?.models, other.models);
  assert(!('models' in login(first!, password)));
  await Promise.all([
    hosts.saveModels(first!, { bindings: [['same-thread', source]] }),
    hosts.saveModels(other, { bindings: [['same-thread', { ...source, provider: 'other' }]] }),
  ]);
  assert.equal((await hosts.getModels(first!)).bindings?.[0]?.[1].provider, 'alpha');
  assert.equal((await hosts.getModels(other)).bindings?.[0]?.[1].provider, 'other');
  assert.deepEqual(await hosts.getModels({ ...first!, user: 'new-user' }), {});
  assert.deepEqual(await hosts.getModels({ ...first!, socket: '/other.sock' }), {});
  assert.deepEqual(await hosts.getModels({ ...first!, fingerprint: 'unknown' }), {});
  await hosts.save({ ...first!, models: { catalogs: [], permission: 'read' } }, true);
  const [edited, unchanged] = await hosts.list();
  assert.deepEqual(await hosts.getCredential(edited!), password);
  assert.deepEqual(unchanged, other);
  await hosts.remove(first!.id);
  await hosts.saveModels(first!, { bindings: [['late', source]] });
  assert.deepEqual(await hosts.getModels(first!), {});
  assert.deepEqual(await hosts.list(), [other]);
  assert.equal((await hosts.getModels(other)).bindings?.[0]?.[1].provider, 'other');
  await hosts.remove(other.id);
  assert(![...values.values()].some((v) => v.includes('same-thread') || v.includes(source.path)));
});

test('a host, account, key or app-server change cannot copy Full Access defaults to a new target', async () => {
  for (const moved of [
    { host: 'new.server' },
    { user: 'new' },
    { port: 2022 },
    { fingerprint: 'new key' },
    { fingerprint: undefined },
    { socket: '/new' },
    { binary: '/codex' },
  ]) {
    const { hosts } = vault();
    const profile: Host = { ...host, models: { permission: 'full', sidePermission: 'full' } };
    await hosts.save(profile, false);
    await hosts.saveModels(profile, { bindings: [['id', { provider: 'p', path: '/file' }]] });
    const [saved] = await hosts.save({ ...profile, ...moved }, false);
    assert.equal(saved?.models, undefined);
    assert.deepEqual(await hosts.getModels(profile), {});
  }
});
