import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { prepareWorkflowFixture, workflowRequest } from './fixtures/workflow-failure-native.js';
import { startPreview } from './fixtures/preview-server.js';

const start = fixture => startPreview(fixture.root, async origin => (await workflowRequest(origin, 'inspect', { identity: {} })).status === 400);

it('preserves native paused state and completed steps across an actual process interruption', async () => {
 const fixture = await prepareWorkflowFixture(); const state = path.join(fixture.root, '.cloudflare/state'); let runtime;
 try {
  runtime = await start(fixture); const firstPid = runtime.pid;
  let call = (op, values) => workflowRequest(runtime.origin, op, values);
  const invoked = await call('invoke', { key: 'restart-one' }); expect(invoked.status).toBe(200); const identity = invoked.value;
  await expect.poll(async () => (await call('audit', { identity })).value, { timeout: 30000 }).toEqual([{ kind: 'attempt', n: 2 }, { kind: 'first', n: 1 }]);
  expect((await call('pause', { identity })).status).toBe(200);
  await expect.poll(async () => (await call('nativeStatus', { identity })).value.status, { timeout: 30000 }).toBe('paused');
  await runtime.stop();
  expect(await fs.readdir(state)).not.toHaveLength(0);
  runtime = await start(fixture); expect(runtime.pid).not.toBe(firstPid);
  call = (op, values) => workflowRequest(runtime.origin, op, values);
  expect((await call('nativeStatus', { identity })).value.status).toBe('paused');
  expect((await call('inspect', { identity })).value.status).toBe('paused');
  expect((await call('resume', { identity })).status).toBe(200);
  expect((await call('event', { identity, payload: { approved: true } })).status).toBe(200);
  await expect.poll(async () => (await call('inspect', { identity })).value.status, { timeout: 30000 }).toBe('complete');
  expect((await call('audit', { identity })).value).toEqual([{ kind: 'approved', n: 1 }, { kind: 'attempt', n: 2 }, { kind: 'first', n: 1 }, { kind: 'last', n: 1 }]);
 } finally { await runtime?.stop(); await fs.rm(fixture.parent, { recursive: true, force: true }); }
}, 240000);
