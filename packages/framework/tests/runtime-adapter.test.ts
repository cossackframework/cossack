import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { assertRuntimeTransportSupport, type CossackRuntimeAdapter } from '../src/runtime-adapter';
import { createApp } from '../src/router';

describe('runtime adapter contract', () => {
  const processAdapter = { name: 'node' } satisfies CossackRuntimeAdapter;

  it('accepts process-local WebSockets and rejects durable state', () => {
    expect(() => assertRuntimeTransportSupport(processAdapter, {
      transport: 'durable-object', stateful: false,
    })).not.toThrow();
    expect(() => assertRuntimeTransportSupport(processAdapter, {
      transport: 'durable-object', stateful: true,
    })).toThrow('process-local');
  });

  it('does not alter Cloudflare behavior without an adapter', () => {
    expect(() => assertRuntimeTransportSupport(undefined, {
      transport: 'durable-object', stateful: true,
    })).not.toThrow();
  });

  it('rejects transports excluded by an adapter capability declaration', () => {
    const electron = {
      name: 'electron',
      supportedTransports: ['http'],
    } satisfies CossackRuntimeAdapter;

    expect(() => assertRuntimeTransportSupport(electron, { transport: 'http' })).not.toThrow();
    expect(() => assertRuntimeTransportSupport(electron, { transport: 'sse' }))
      .toThrow('electron runtime does not support the "sse" transport');
    expect(() => assertRuntimeTransportSupport(electron, { transport: 'durable-object' }))
      .toThrow('Supported transports: http');
  });

  it('preserves existing adapter behavior when capabilities are omitted', () => {
    expect(() => assertRuntimeTransportSupport(processAdapter, { transport: 'sse' })).not.toThrow();
    expect(() => assertRuntimeTransportSupport(processAdapter, { transport: 'durable-object' })).not.toThrow();
  });

  it('hydrates the adapter runtime identity for shared components', async () => {
    const app = createApp({
      runtimeAdapter: {
        name: 'node',
        getClientMetadata: () => ({ platform: 'embedded', capability: 'test-token' }),
      },
    });

    const response = await app.request('/this-page-does-not-exist');
    const html = await response.text();

    expect(html).toContain('"runtime":{"platform":"embedded","capability":"test-token","adapter":"node"}');
  });
});
