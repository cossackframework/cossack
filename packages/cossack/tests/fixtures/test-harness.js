import { createTestHarness as createWranglerHarness } from 'wrangler';

const ATTEMPTS = 5;

/** Wrangler 4.114 can answer 500 on a connection that was idle for five seconds. */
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

export function createTestHarness(options) {
  return resendDroppedRequests(createWranglerHarness(options));
}
