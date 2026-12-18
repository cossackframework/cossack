import { afterEach, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createTestHarness } from './fixtures/test-harness.js';
import { readRpcStream } from '../../core/dist/index.js';

let directory;
let server;
afterEach(async () => {
  await server?.close();
  if (directory) await fs.rm(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it('coordinates native RPC callbacks across Workers and keeps SQLite state after reload', async () => {
  vi.stubEnv('WRANGLER_SEND_METRICS', 'false');
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-sse-coordinator-'));
  const installedRoot = process.env.COSSACK_SSE_INSTALLED_FRAMEWORK_ROOT;
  const installedFramework = installedRoot && await fs.realpath(path.join(installedRoot, 'node_modules/@cossackframework/framework'));
  const installedManifest = installedFramework && JSON.parse(await fs.readFile(path.join(installedFramework, 'package.json'), 'utf8'));
  const coordinator = installedFramework
    ? path.join(installedFramework, installedManifest.exports['./SseDurableObject'].import)
    : fileURLToPath(new URL('../../framework/src/SseDurableObject.ts', import.meta.url));
  // The encoder is intentionally a private-module regression, not a public API import claim.
  const rpcStream = installedFramework
    ? path.join(path.dirname(coordinator), 'transports/rpc-stream.js')
    : fileURLToPath(new URL('../../framework/src/transports/rpc-stream.ts', import.meta.url));
  const main = path.join(directory, 'worker.ts');
  await fs.writeFile(main, `
    import { AsyncLocalStorage } from 'node:async_hooks';
    import { SseDurableObject } from ${JSON.stringify(coordinator)};
    import { createRpcStreamResponse } from ${JSON.stringify(rpcStream)};
    export { SseDurableObject };
    const scope = new AsyncLocalStorage();
    let closed = 0;
    let started = 0;
    const stubFor = (env, request) => env.COSSACK_SSE.getByName(
      JSON.stringify(['page', new URL(request.url).searchParams.get('scope') || 'shared']));
    export default {
      async fetch(request, env) {
        const url = new URL(request.url);
        const stub = stubFor(env, request);
        if (url.pathname === '/state') {
          return Response.json(await stub.currentState());
        }
        if (url.pathname === '/updates') {
          return Response.json(await stub.updates(Number(url.searchParams.get('after') || 0)));
        }
        if (url.pathname === '/initialize') {
          return Response.json(await stub.initialize(url.searchParams.get('state') || JSON.stringify({ count: 0 })));
        }
        if (url.pathname === '/publish') {
          return Response.json(await stub.publish(url.searchParams.get('state') || '{"count":100}'));
        }
        if (url.pathname === '/broadcast') {
          return Response.json(await stub.broadcast('event', JSON.stringify({ eventName: 'ping', payload: [url.searchParams.get('value') || 'x'] })));
        }
        if (url.pathname === '/counts') return Response.json({ started, closed });
        return scope.run(env.MARK, async () => {
          const inRequest = AsyncLocalStorage.snapshot();
          return stub.execute(state => inRequest(async () => {
            const snapshot = JSON.parse(state);
            started++;
            if (url.pathname === '/custom' || url.pathname === '/native-ndjson') {
              let sent = false;
              let cancelled = false;
              return new Response(new ReadableStream({
                async pull(controller) {
                  if (!sent) { sent = true; controller.enqueue(new TextEncoder().encode('first')); return; }
                  await new Promise(resolve => setTimeout(resolve, 300));
                  if (!cancelled) { closed++; controller.close(); }
                },
                cancel() { cancelled = true; closed++; },
              }, { highWaterMark: 0 }), { headers: url.pathname === '/native-ndjson'
                ? { 'Content-Type': 'application/x-cossack-rpc+ndjson', 'X-Cossack-Rpc-Response': 'native', 'X-Native': 'kept' }
                : { 'Content-Type': 'text/plain' } });
            }
            return createRpcStreamResponse({
              requestId: crypto.randomUUID(), signal: request.signal,
              getState: () => url.pathname === '/invalid-state' ? undefined : snapshot,
              cleanup: async () => { closed++; },
              result: (async function* () {
                await new Promise(resolve => setTimeout(resolve, 10));
                snapshot.count++;
                yield { count: snapshot.count, worker: scope.getStore() };
                if (url.pathname === '/slow') await new Promise(resolve => setTimeout(resolve, 100));
                return snapshot.count;
              })(),
            });
          }));
        });
      },
    };
  `);
  // Direct legacy execute(callback) calls test response-body cancellation.
  // The production router supplies a private operation ID and cancellation
  // callback; the next native case and generated app test that protocol.
  const common = { main, compatibility_date: '2026-06-06', compatibility_flags: ['nodejs_compat'] };
  const options = { root: directory, workers: [
    { config: { ...common, name: 'first', vars: { MARK: 'first' },
      durable_objects: { bindings: [{ name: 'COSSACK_SSE', class_name: 'SseDurableObject' }] },
      migrations: [{ tag: 'v1', new_sqlite_classes: ['SseDurableObject'] }] } },
    { config: { ...common, name: 'second', vars: { MARK: 'second' },
      durable_objects: { bindings: [{ name: 'COSSACK_SSE', class_name: 'SseDurableObject', script_name: 'first' }] } } },
  ] };
  server = createTestHarness(options);
  const { url } = await server.listen();
  const invoke = async (worker, route = '/increment') => {
    const response = await server.getWorker(worker).fetch(new URL(route, url));
    expect(response.status).toBe(200);
    const frames = [];
    for await (const frame of readRpcStream(response)) frames.push(frame);
    return frames;
  };

  // Uninitialized scopes report no snapshot; initialization is first-write-wins.
  expect(await (await server.fetch('/state')).json()).toBe(null);
  const firstInit = await (await server.fetch(`/initialize?state=${encodeURIComponent('{"count":5}')}`)).json();
  expect(firstInit).toEqual({ state: '{"count":5}', cursor: 0, fresh: true });
  const secondInit = await (await server.fetch(`/initialize?state=${encodeURIComponent('{"count":0}')}`)).json();
  expect(secondInit).toEqual({ state: '{"count":5}', cursor: 0, fresh: false });

  // A native Response can use the RPC MIME type as ordinary user data. Its
  // reserved marker must win before the coordinator attempts protocol parsing.
  const native = await server.getWorker('first').fetch(new URL('/native-ndjson', url));
  expect(native.headers.get('X-Native')).toBe('kept');
  expect(await native.text()).toBe('first');
  expect(await (await server.fetch('/state')).json()).toEqual({ state: '{"count":5}', cursor: 0 });

  const calls = await Promise.all(Array.from({ length: 6 }, (_, i) => invoke(i % 2 ? 'second' : 'first')));
  expect(calls.map(frames => frames.at(-1).value).sort((a, b) => a - b)).toEqual([6, 7, 8, 9, 10, 11]);
  calls.forEach((frames, i) => expect(frames[0].value.worker).toBe(i % 2 ? 'second' : 'first'));
  const state = async () => (await server.fetch('/state')).json();
  expect(JSON.parse((await state()).state)).toEqual({ count: 11 });
  await server.fetch(`/initialize?scope=other&state=${encodeURIComponent('{"count":0}')}`);
  const other = await invoke('second', '/increment?scope=other');
  expect(other.at(-1).value).toBe(1);

  // Ordinary JSON responses pass through the coordinator unchanged; an
  // explicit publish makes their state authoritative for later actions.
  const published = await (await server.fetch(`/publish?state=${encodeURIComponent('{"count":100}')}`)).json();
  expect(published.cursor).toBeGreaterThan(0);
  expect((await invoke('first')).at(-1).value).toBe(101);

  // Broadcasts append events without replacing the authoritative state.
  await server.fetch('/broadcast?value=hello');
  const updates = await (await server.fetch('/updates')).json();
  expect(JSON.parse(updates.snapshot.state)).toEqual({ count: 101 });
  expect(updates.events.at(-1)).toMatchObject({ event: 'event', data: '{"eventName":"ping","payload":["hello"]}' });

  // A direct legacy caller without an operation ID/cancel bridge cannot
  // cancel its queued callback. It still runs at most once and does not deadlock.
  const slow = invoke('first', '/slow');
  await new Promise(resolve => setTimeout(resolve, 20));
  const abandoned = new AbortController();
  const queued = fetch(new URL('/increment', url), { signal: abandoned.signal })
    .catch(() => 'aborted');
  await new Promise(resolve => setTimeout(resolve, 15));
  abandoned.abort();
  await queued;
  expect((await slow).at(-1).value).toBe(102);
  expect((await invoke('second')).at(-1).value).toBeGreaterThan(102);

  // Frames without object state fail the stream explicitly and release the slot.
  const invalid = await server.getWorker('first').fetch(new URL('/invalid-state', url));
  expect(invalid.status).toBe(200);
  await expect((async () => { for await (const frame of readRpcStream(invalid)) void frame; })())
    .rejects.toThrow();
  expect((await invoke('first')).at(-1).value).toBeGreaterThan(103);

  await server.update({ ...options, workers: options.workers.map(worker => ({ config: {
    ...worker.config, vars: { ...worker.config.vars, RELOAD: true },
  } })) });
  const beforeReload = JSON.parse((await state()).state).count;
  expect(beforeReload).toBeGreaterThanOrEqual(104);
  expect(JSON.parse((await state()).state)).toEqual({ count: beforeReload });

  // Bounded history: after more than MAX_EVENTS publications, an old cursor no
  // longer has a complete log — updates() reports resync and the subscriber
  // receives the authoritative snapshot instead of a gap.
  for (let index = 0; index < 140; index++) {
    await server.fetch(`/publish?state=${encodeURIComponent(`{"count":${200 + index}}`)}`);
  }
  const pruned = await (await server.fetch('/updates?after=2')).json();
  expect(pruned.resync).toBe(true);
  expect(pruned.events).toEqual([]);
  expect(JSON.parse(pruned.snapshot.state)).toEqual({ count: 339 });
  const resumedFromStale = await (await server.fetch('/updates?after=100')).json();
  expect(resumedFromStale.resync).toBe(false);
  expect(resumedFromStale.events.length).toBeGreaterThan(0);
  // The coordinator survives the reload with its SQLite state intact.
  expect((await invoke('second')).at(-1).value).toBe(340);
  const slowHttp = await fetch(new URL('/slow', url));
  const reader = slowHttp.body.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('yield');
  await reader.cancel();
  // The canceled response must release the serialization slot.
  expect((await invoke('first')).at(-1).value).toBeGreaterThan(340);

  // A custom streaming Response holds the same slot and releases it on cancel.
  const custom = await fetch(new URL('/custom', url));
  const customReader = custom.body.getReader();
  expect(new TextDecoder().decode((await customReader.read()).value)).toBe('first');
  const beforeQueued = await (await server.fetch('/counts')).json();
  const afterCustom = invoke('second');
  await new Promise(resolve => setTimeout(resolve, 20));
  expect((await (await server.fetch('/counts')).json()).started).toBe(beforeQueued.started);
  await customReader.cancel();
  expect((await afterCustom).at(-1).type).toBe('done');
}, 60_000);

it('atomically consumes signed flash nonces across Workers and rejects invalid expiry input', async () => {
  vi.stubEnv('WRANGLER_SEND_METRICS', 'false');
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-flash-claims-'));
  const coordinator = fileURLToPath(new URL('../../framework/src/SseDurableObject.ts', import.meta.url));
  const main = path.join(directory, 'worker.ts');
  await fs.writeFile(main, `
    import { SseDurableObject } from ${JSON.stringify(coordinator)};
    export { SseDurableObject };
    export default { async fetch(request, env) {
      const url = new URL(request.url);
      const nonce = url.searchParams.get('nonce') || '';
      const expiresAt = Date.now() + Number(url.searchParams.get('expiresInMs'));
      return Response.json(await env.COSSACK_SSE.getByName('cossack.flash.v1:' + nonce).claimFlash(nonce, expiresAt));
    } };
  `);
  const common = { main, compatibility_date: '2026-06-06', compatibility_flags: ['nodejs_compat'] };
  server = createTestHarness({ root: directory, workers: [
    { config: { ...common, name: 'claim-first',
      durable_objects: { bindings: [{ name: 'COSSACK_SSE', class_name: 'SseDurableObject' }] },
      migrations: [{ tag: 'v1', new_sqlite_classes: ['SseDurableObject'] }] } },
    { config: { ...common, name: 'claim-second',
      durable_objects: { bindings: [{ name: 'COSSACK_SSE', class_name: 'SseDurableObject', script_name: 'claim-first' }] } } },
  ] });
  const { url } = await server.listen();
  const nonce = crypto.randomUUID();
  const claimPath = `/claim?nonce=${nonce}&expiresInMs=300000`;
  const claims = await Promise.all(['claim-first', 'claim-second'].map(worker =>
    server.getWorker(worker).fetch(new URL(claimPath, url)).then(response => response.json())));
  expect(claims.sort()).toEqual([false, true]);
  expect(await (await server.getWorker('claim-first').fetch(new URL(claimPath, url))).json()).toBe(false);
  expect(await (await server.fetch('/claim?nonce=invalid&expiresInMs=300000')).json()).toBe(false);
  expect(await (await server.fetch(`/claim?nonce=${crypto.randomUUID()}&expiresInMs=-1`)).json()).toBe(false);
}, 60_000);

it('cancels native queued callbacks and pending guards without releasing another action’s slot', async () => {
  vi.stubEnv('WRANGLER_SEND_METRICS', 'false');
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-sse-cancellation-'));
  const coordinator = fileURLToPath(new URL('../../framework/src/SseDurableObject.ts', import.meta.url));
  const limiter = fileURLToPath(new URL('../../core/src/shared/rate-limit-io.ts', import.meta.url));
  const main = path.join(directory, 'worker.ts');
  await fs.writeFile(main, `
    import { SseDurableObject } from ${JSON.stringify(coordinator)};
    import { runRateLimitOperation } from ${JSON.stringify(limiter)};
    export { SseDurableObject };
    const gates = new Map(); const started = []; const invoked = []; const signals = new Map();
    export default { async fetch(request, env) {
      const url = new URL(request.url); const id = url.searchParams.get('id');
      const stub = env.COSSACK_SSE.getByName('cancellation');
      if (url.pathname === '/initialize') return Response.json(await stub.initialize('{}'));
      if (url.pathname === '/status') return Response.json({ queue: await stub.queueStatus(), started, invoked,
        aborted: [...signals].filter(([, signal]) => signal.aborted).map(([id]) => id) });
      if (url.pathname === '/cancel') { await stub.cancel(id); return new Response('cancelled'); }
      if (url.pathname === '/release') { gates.get(id)?.(); return new Response('released'); }
      const controller = new AbortController();
      return stub.execute(async () => {
        started.push(id); const observation = { aborted: false }; signals.set(id, observation);
        controller.signal.addEventListener('abort', () => { observation.aborted = true; }, { once: true });
        if (url.pathname === '/raw') return new Response(new ReadableStream({
          start(output) { output.enqueue(new TextEncoder().encode('first')); },
          pull() { return new Promise(resolve => gates.set(id, resolve)); },
          cancel() { return new Promise(() => {}); },
        }, { highWaterMark: 0 }));
        try {
          if (url.pathname === '/held') await runRateLimitOperation({ signal: controller.signal, timeoutMs: 30000 },
            () => new Promise(resolve => gates.set(id, resolve)));
          invoked.push(id); return Response.json({ id });
        } catch { return Response.json({ cancelled: true }, { status: 499 }); }
      }, id, async () => { controller.abort(); });
    } };
  `);
  const common = { main, compatibility_date: '2026-06-06', compatibility_flags: ['nodejs_compat'] };
  server = createTestHarness({ root: directory, workers: [{ config: {
    ...common, name: 'queue',
    durable_objects: { bindings: [{ name: 'COSSACK_SSE', class_name: 'SseDurableObject' }] },
    migrations: [{ tag: 'v1', new_sqlite_classes: ['SseDurableObject'] }],
  } }, { config: { ...common, name: 'peer',
    durable_objects: { bindings: [{ name: 'COSSACK_SSE', class_name: 'SseDurableObject', script_name: 'queue' }] },
  } }] });
  const { url } = await server.listen();
  await server.fetch('/initialize');
  const origin = server.getWorker('peer');
  const status = async () => (await origin.fetch(new URL('/status', url))).json();
  const invoke = (route, id) => origin.fetch(new URL(`${route}?id=${id}`, url))
    .then(async response => ({ status: response.status, body: await response.json() }));
  const first = invoke('/held', 'first');
  await vi.waitFor(async () => expect((await status()).started).toEqual(['first']));
  expect((await invoke('/held', 'first')).status).toBe(409);
  const queued = Array.from({ length: 31 }, (_, index) => invoke('/held', `queued-${index}`));
  await vi.waitFor(async () => expect((await status()).queue).toEqual({ pending: 32, queued: 31, active: true }));
  expect((await invoke('/held', 'overflow')).status).toBe(429);
  for (let index = 0; index < 31; index++) await server.fetch(`/cancel?id=queued-${index}`);
  expect((await Promise.all(queued)).map(result => result.status)).toEqual(Array(31).fill(499));
  expect((await status()).started).toEqual(['first']);
  expect((await status()).queue).toEqual({ pending: 1, queued: 0, active: true });
  const successor = invoke('/increment', 'successor');
  await vi.waitFor(async () => expect((await status()).queue.queued).toBe(1));
  expect((await status()).invoked).toEqual([]);
  await server.fetch('/cancel?id=first');
  expect((await first).status).toBe(499);
  expect(await successor).toEqual({ status: 200, body: { id: 'successor' } });
  expect((await status()).aborted).toContain('first');
  expect((await status()).queue).toEqual({ pending: 0, queued: 0, active: false });
  // The provider deliberately ignores abort. Its late success must never invoke
  // application work, and progress above occurred before that success.
  await origin.fetch(new URL('/release?id=first', url));
  expect((await status()).invoked).toEqual(['successor']);
  expect((await invoke('/increment', 'queued-0')).status).toBe(200);
  const raw = await origin.fetch(new URL('/raw?id=raw', url));
  const afterRaw = invoke('/increment', 'after-raw');
  await vi.waitFor(async () => expect((await status()).queue.queued).toBe(1));
  await server.fetch('/cancel?id=raw');
  expect((await afterRaw).status).toBe(200);
  void raw.body.cancel().catch(() => {});
  expect((await status()).queue.pending).toBe(0);
  // Remote producer shutdown is not asserted. The local coordinator releases
  // ownership even though that producer's cancel hook never resolves.
  await origin.fetch(new URL('/release?id=raw', url));
}, 60_000);
