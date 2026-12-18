import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import type { Chat } from '../../src/core/chat';
import { login } from '../../src/core/hosts';
import type { ModelStorage } from '../../src/core/models';
import { Workspace } from '../../src/core/workspace';
import { type fixture, pipe, until } from './fixture';

export type World = Awaited<ReturnType<typeof fixture>>;
export function makeWire(world: World, host = world.host) {
  return pipe(login(host, { kind: 'password', value: world.password }));
}

export function workspace(world: World, host = world.host, storage?: ModelStorage) {
  return new Workspace(host, () => makeWire(world, host), randomUUID, storage);
}

export async function connected(
  t: TestContext,
  world: World,
  host = world.host,
  storage?: ModelStorage,
) {
  const ws = workspace(world, host, storage);
  t.after(() => ws.dispose());
  await ws.open();
  await until(() => !ws.snapshot().fetching, 'initial history');
  return ws;
}

export async function send(chat: Chat, text: string) {
  assert(await chat.send(text), chat.snapshot().error);
  await until(() => !chat.snapshot().running && !chat.snapshot().busy, 'turn completion');
  assert(!chat.snapshot().error, chat.snapshot().error);
}
