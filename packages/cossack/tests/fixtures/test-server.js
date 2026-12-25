import path from 'node:path';
import { build } from 'vite';
import { createTestServer as createCloudflareTestServer } from '@cloudflare/test-server';

const ATTEMPTS = 5;

/** Miniflare can answer 500 on a connection that was idle for five seconds. */
async function isDroppedConnection(response) {
  if (response.status !== 500 || !response.headers.get('content-type')?.startsWith('text/plain')) return false;
  const body = await response.clone().text();
  return body.startsWith('Error: Network connection lost.') && body.includes('miniflare/dist/src/workers/core/entry.worker.js');
}

function canResend(input, init) {
  const isRequest = typeof input === 'object' && input !== null && 'body' in input;
  return !(isRequest && input.body) && typeof init?.body?.getReader !== 'function'
    && typeof init?.body?.[Symbol.asyncIterator] !== 'function';
}

export function resendDroppedRequests(server) {
  const send = server.fetch.bind(server);
  server.fetch = async (input, init) => {
    for (let attempt = 1; ; attempt++) {
      const response = await send(input, init);
      if (attempt === ATTEMPTS || !canResend(input, init) || !await isDroppedConnection(response)) return response;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  return server;
}

export function createTestServer(options) {
  return resendDroppedRequests(createCloudflareTestServer(options));
}

/** Bindings for `envOverrides`. The Worker must declare each name. */
export const textBindings = values =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { type: 'text', value }]));

export const sqliteObject = { type: 'durable-object', storage: 'sqlite' };
export const durableObject = (worker, exportName) => ({ type: 'durable-object', worker, exportName });

/** Bundles a TypeScript Worker to the `manifest` of an inline Worker. */
export async function bundleWorker(main) {
  const mode = process.env.NODE_ENV;
  try {
    const { output } = await build({
      configFile: false, logLevel: 'error', root: path.dirname(main),
      ssr: { noExternal: true }, resolve: { conditions: ['workerd', 'worker', 'module'] },
      build: { ssr: main, write: false, target: 'esnext', minify: false,
        rolldownOptions: { external: /^(?:node|cloudflare):/, output: { codeSplitting: false } } },
    });
    return { mainModule: 'index.js', modules: { 'index.js': { type: 'esm', contents: output[0].code } } };
  } finally {
    // Vite sets NODE_ENV when it is unset.
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
  }
}
