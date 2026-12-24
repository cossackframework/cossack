// @vitest-environment node
import { createRequire } from 'node:module';
import type { Context } from 'hono';
import { expect, it, vi } from 'vitest';
import { defineApi } from '../src/api';
import { matchedRoutes, routePath } from '../src/hono-route';
import { createRequestContextMiddleware } from '../src/middlewares/request-context';

it('wraps `header` when it is a getter without a setter, as in Hono 5', async () => {
  const written = vi.fn();
  const values = new Map<string, unknown>();
  class GetterContext {
    get header() { return written; }
    get set() { return (key: string, value: unknown) => { values.set(key, value); }; }
    get get() { return (key: string) => values.get(key); }
  }
  const c = new GetterContext() as unknown as Context;
  await createRequestContextMiddleware()(c, async () => { c.header('X-Test', 'yes'); });
  expect(written).toHaveBeenCalledWith('X-Test', 'yes', undefined);
  expect(() => c.header('X-Late', 'no')).toThrow();
});

it('answers an API request from an app that loads another copy of Hono', async () => {
  const { Hono: OtherHono } = createRequire(import.meta.url)('hono') as typeof import('hono');
  const app = new OtherHono();
  app.get('/items/:id', defineApi({ authorize: () => false, handler: c => c.c.text('ok') }) as never);
  expect((await app.request('/items/1')).status).toBe(403);
});

it('has no route for a context without route data', () => {
  const c = { req: {} } as unknown as Context;
  expect(routePath(c)).toBe('');
  expect(matchedRoutes(c)).toEqual([]);
});
