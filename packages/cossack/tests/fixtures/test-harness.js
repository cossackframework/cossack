import { createTestHarness as createWranglerHarness } from 'wrangler';

const ATTEMPTS = 5;

/**
 * Wrangler's harness sends requests to the Worker through a proxy that keeps idle connections.
 * In Wrangler 4.114 the Worker's side closes a connection after about five idle seconds, and a
 * request the proxy sends at that moment is answered 500 "Network connection lost" without
 * reaching the Worker. Wrangler 4.152 and newer do not do this.
 */
async function isDroppedConnection(response) {
  if (response.status !== 500 || !response.headers.get('content-type')?.startsWith('text/plain')) return false;
  const body = await response.clone().text();
  return body.startsWith('Error: Network connection lost.') && body.includes('miniflare/dist/src/workers/core/entry.worker.js');
}

/** A stream can be read once, so a request that carries one is not sent again. */
function canResend(input, init) {
  const isRequest = typeof input === 'object' && input !== null && 'body' in input;
  return !(isRequest && input.body) && typeof init?.body?.getReader !== 'function'
    && typeof init?.body?.[Symbol.asyncIterator] !== 'function';
}

/** Sends a request again when the harness's proxy lost its connection. An answer of the Worker is never retried. */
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

/** Wrangler's `createTestHarness`, for tests: use this one, not the import from `wrangler`. */
export function createTestHarness(options) {
  return resendDroppedRequests(createWranglerHarness(options));
}
