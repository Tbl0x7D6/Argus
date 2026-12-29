import test from 'node:test';
import assert from 'node:assert/strict';
import { PreferencesStore, defaults } from '../src/core/preferences';
import { login, type Host } from '../src/core/hosts';
import { pinnedThreads, type Thread } from '../src/core/history';
import type { Call } from '../src/core/rpc';
import { sidebar, sidebarRows } from '../src/core/sidebar';
import { Workspace } from '../src/core/workspace';
import { vault } from './vault';

function host(id: string): Host {
  return {
    id,
    label: id,
    user: 'dev',
    host: id + '.example.org',
    port: 22,
    auth: 'password',
    fingerprint: 'SHA256:test',
  };
}
function source(profile: Host, ...threads: Thread[]) {
  const ws = new Workspace(
    profile,
    () => {
      throw Error('unexpected dial');
    },
    () => '',
  );
  ws.snapshot().threads = threads;
  return ws;
}

test('workspace identity includes the host and full path, while pins are globally ordered and deduplicated', () => {
  const a = source(
    { ...host('first'), pins: [{ id: 'x', order: 2 }] },
    { id: 'x', cwd: '/a', updatedAt: 5 },
    { id: 'x', cwd: '/a' },
    { id: '1', cwd: '/a/ui', updatedAt: 4 },
    { id: '2', cwd: '/b/ui', updatedAt: 2 },
    { id: '3', cwd: '/a/ui/', updatedAt: 7 },
    { id: 'side', attachedToThreadId: '1' },
    { id: 'temp', ephemeral: true },
  );
  const b = source(
    { ...host('second'), pins: [{ id: 'x', order: 1 }] },
    { id: 'x', cwd: '/a', updatedAt: 3 },
    { id: '1', cwd: '/a/ui', updatedAt: 6 },
  );
  const data = sidebar([a, b], '', false);
  assert.deepEqual(
    data.pins.map((p) => p.ws.host.id),
    ['second', 'first'],
  );
  assert.deepEqual(
    data.groups.map((g) => [g.name, ...g.rows.map((r) => r.thread.id)]),
    [
      ['/a/ui', '3', '1'],
      ['ui', '1'],
      ['/b/ui', '2'],
    ],
  );
  const key = data.groups[0]!.key;
  const rows = (folded = false, expanded = false) =>
    sidebarRows(data, new Set(folded ? [key] : []), new Set(expanded ? [key] : []), 1, '');
  assert.equal(rows().filter((r) => r.kind === 'more').length, 1);
  assert.equal(rows(true).filter((r) => r.kind === 'thread').length, 4);
  assert.equal(rows(false, true).filter((r) => r.kind === 'thread').length, 6);
  assert.equal(new Set(rows().map((r) => r.key)).size, rows().length);
  assert.equal(sidebar([a, b], 'new search', false).groups.length, 0);
  assert.equal(sidebar([a, b], '', true).pins.length, 0);
});

test('only requested main threads can populate pins from beyond the latest page', async () => {
  const ids = Array.from({ length: 51 }, (_, i) => String(i));
  let calls = 0;
  const rpc = {
    async call(method: string, params: { includedThreadIds: string[]; archived: boolean }) {
      assert.equal(method, 'thread/list');
      assert.equal(params.archived, false);
      calls++;
      return {
        data: [
          { id: 'unrelated' },
          { id: '0', attachedToThreadId: 'other' },
          ...params.includedThreadIds.map((id) => ({ id })),
        ],
      };
    },
  } as unknown as Call;
  assert.deepEqual(
    (await pinnedThreads(rpc, ids)).map((row) => row.id),
    ids,
  );
  assert.equal(calls, 2);
});

test('pins and host switches persist atomically without copying a secret or following a changed endpoint', async () => {
  const { hosts, blockWrites } = vault();
  const a = host('a'),
    b = host('b');
  const auth = { kind: 'password' as const, value: 'fixture' };
  await hosts.save(a, true, auth);
  await hosts.save(b, false);
  await Promise.all([hosts.updatePin(a, 'shared', 'pin'), hosts.updatePin(b, 'shared', 'pin')]);
  await hosts.updatePin(b, 'shared', { swap: { hostId: a.id, threadId: 'shared' } });
  await hosts.setEnabled(a.id, false);
  const off = (await hosts.list())[0]!;
  assert.throws(() => login(off, auth), /启用/);
  assert.equal(off.pins?.[0]?.order, 2);
  assert.deepEqual(await hosts.getCredential(off), auth);
  await hosts.save({ ...a, label: 'new label' }, true);
  assert((await hosts.list())[0]?.disabled);
  await hosts.setEnabled(a.id, true);
  const enabled = (await hosts.list())[0]!;
  assert(!enabled.disabled);
  assert.deepEqual(enabled.pins, off.pins);
  await hosts.save({ ...a, port: 2222 }, true);
  assert.equal((await hosts.list())[0]?.pins, undefined);
  await assert.rejects(hosts.updatePin(a, 'shared', 'pin'));
  blockWrites();
  await assert.rejects(hosts.setEnabled(b.id, false));
  assert(!(await hosts.list())[1]?.disabled);
  assert.equal((await hosts.list())[1]?.pins?.[0]?.order, 1);
});

test('display preferences survive rapid changes and fall back safely for unknown choices', async () => {
  const { storage } = vault();
  const settings = new PreferencesStore(storage);
  await Promise.all([
    settings.update({ appearance: 'dark', keepSsh: false }),
    settings.update({ groupLimit: 10, showPaths: true }),
  ]);
  const next = new PreferencesStore(storage);
  await next.load();
  assert.deepEqual(next.snapshot(), {
    ...defaults,
    appearance: 'dark',
    keepSsh: false,
    groupLimit: 10,
    showPaths: true,
  });
  await storage.set(
    'argus.preferences.v1',
    '{"appearance":"blue","groupLimit":-1,"collapseTools":false}',
  );
  await next.load();
  assert.deepEqual(next.snapshot(), { ...defaults, collapseTools: false });
  assert.equal(next.snapshot().keepSsh, true);
});
