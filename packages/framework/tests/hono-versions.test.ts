// @vitest-environment node
import type { Context } from 'hono';
import { expect, it, vi } from 'vitest';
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
