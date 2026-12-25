// @vitest-environment node
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Hono, type Context } from 'hono';
import { expect, it } from 'vitest';
import { defineApi } from '../src/api';
import { matchedRoutes, routePath } from '../src/hono-route';

it('answers an API request from an app that loads another copy of Hono', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-hono-copy-'));
  try {
    const source = path.join(path.dirname(createRequire(import.meta.url).resolve('hono')), '..');
    await fs.cp(source, folder, { recursive: true });
    const { Hono: OtherHono } = await import(/* @vite-ignore */ pathToFileURL(path.join(folder, 'dist/index.js')).href) as typeof import('hono');
    expect(OtherHono).not.toBe(Hono);
    const app = new OtherHono();
    app.get('/items/:id', c => c.text(`${routePath(c)}|${matchedRoutes(c).length}`));
    app.post('/items/:id', defineApi({ authorize: () => false, handler: c => c.c.text('ok') }) as never);
    expect(await (await app.request('/items/1')).text()).toBe('|0');
    expect((await app.request('/items/1', { method: 'POST' })).status).toBe(403);
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
});

it('has no route for a context without route data', () => {
  const c = { req: {} } as unknown as Context;
  expect(routePath(c)).toBe('');
  expect(matchedRoutes(c)).toEqual([]);
});
