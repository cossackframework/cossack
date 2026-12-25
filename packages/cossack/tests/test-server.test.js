import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bundleWorker, resendDroppedRequests } from './fixtures/test-server.js';

const dropped = () => new Response(
  'Error: Network connection lost.\n    at async Object.fetch (file:///repo/node_modules/miniflare/dist/src/workers/core/entry.worker.js:4709:22)',
  { status: 500, headers: { 'content-type': 'text/plain;charset=UTF-8' } });
const serverWith = (...answers) => {
  const fetch = vi.fn(async () => answers.length > 1 ? answers.shift()() : answers[0]());
  return { fetch, server: resendDroppedRequests({ fetch }) };
};

describe('test server', () => {
  it('sends a request again when the proxy lost its connection', async () => {
    const { fetch, server } = serverWith(dropped, dropped, () => new Response('done'));
    const init = { method: 'POST', body: '{"a":1}' };
    expect(await (await server.fetch('/x', init)).text()).toBe('done');
    expect(fetch.mock.calls).toEqual([['/x', init], ['/x', init], ['/x', init]]);
  });

  it('returns a failure of the Worker as it is, with its body unread', async () => {
    for (const answer of [
      () => Response.json({ error: 'Internal Server Error' }, { status: 500 }),
      () => new Response('Error: Network connection lost.', { status: 500 }),
    ]) {
      const { fetch, server } = serverWith(answer);
      const response = await server.fetch('/x');
      expect(response.status).toBe(500);
      expect(await response.text()).toContain('Error');
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it('stops after five tries and returns the last answer', async () => {
    const { fetch, server } = serverWith(dropped);
    expect(await (await server.fetch('/x')).text()).toContain('Network connection lost');
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('does not send a stream again', async () => {
    const { fetch, server } = serverWith(dropped);
    expect((await server.fetch('/x', { method: 'POST', body: new ReadableStream(), duplex: 'half' })).status).toBe(500);
    expect((await server.fetch(new Request('http://x/', { method: 'POST', body: 'a' }))).status).toBe(500);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('bundleWorker', () => {
  let directory;
  afterEach(async () => {
    vi.unstubAllEnvs();
    await fs.rm(directory, { recursive: true, force: true });
  });

  it.each([undefined, 'development'])('leaves NODE_ENV as %s, also when the build fails', async mode => {
    vi.stubEnv('NODE_ENV', mode);
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-bundle-worker-'));
    const main = path.join(directory, 'worker.ts');
    await fs.writeFile(main, 'export default { fetch: () => new Response("ok") };');
    expect((await bundleWorker(main)).modules['index.js'].contents).toContain('ok');
    expect(process.env.NODE_ENV).toBe(mode);
    await fs.writeFile(main, 'export default {');
    await expect(bundleWorker(main)).rejects.toThrow();
    expect(process.env.NODE_ENV).toBe(mode);
    expect('NODE_ENV' in process.env).toBe(mode !== undefined);
  });
});
