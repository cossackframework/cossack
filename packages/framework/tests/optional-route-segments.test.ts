import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { Cossack, Page, Server, type Middleware } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import {
  buildRoutesManifest, compareHttpRoutes, computeRouteIds, createNotFoundResolver, createRouteMatcher,
  filePathToHttpRoute, filePathToRoutePath, requiredRoutePattern, resolvePageRouteFiles, resolveStaticRoutePath,
} from '../src/route-ids';
import { renderRouteSource } from '../src/route-codegen';
import { findReservedTransportPath } from '../src/transport-routes';

// One optional segment `[[name]]`, as the last segment: the page answers the URL
// with and without it. A sibling index page answers the URL without it.
const { registry, guardLog } = vi.hoisted(() => ({
  registry: { pages: {} as Record<string, any>, layouts: {} as Record<string, any>, loadings: {} as Record<string, any> },
  guardLog: [] as string[],
}));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

const guard = (name: string): Middleware => async (c, next) => {
  guardLog.push(`${name}:${c.req.param('id') ?? '-'}`);
  await next();
};

@Page({ transport: 'http', middlewares: [guard('posts')] })
class PostsPage extends Cossack {
  render() { return html`<main data-page="posts" data-id="${this.c.req.param('id') ?? 'none'}"></main>`; }
  @Server() async current() { return this.c.req.param('id') ?? null; }
}

@Page({ transport: 'http', middlewares: [guard('notes')] })
class NotesPage extends Cossack {
  render() { return html`<main data-page="notes" data-id="${this.c.req.param('id') ?? 'none'}"></main>`; }
  @Server() async current() { return this.c.req.param('id') ?? null; }
}

@Page({ transport: 'http' })
class NotesIndexPage extends Cossack { render() { return html`<main data-page="notes-index"></main>`; } }

@Page({ transport: 'http' })
class NewNotePage extends Cossack { render() { return html`<main data-page="notes-new"></main>`; } }

const postsPath = '/src/pages/posts/[[id]]/index.ts';
const notesPath = '/src/pages/notes/[[id]].ts';
const notesIndexPath = '/src/pages/notes/index.ts';
const newNotePath = '/src/pages/notes/new.ts';
registry.pages[postsPath] = { default: PostsPage };
registry.pages[notesPath] = { default: NotesPage };
registry.pages[notesIndexPath] = { default: NotesIndexPage };
registry.pages[newNotePath] = { default: NewNotePage };

const { createApp } = await import('../src/router');
const { checkPageRouteParams, checkRouteParams } = await import('../src/transports/rpc-target');
const routeIds = computeRouteIds(Object.keys(registry.pages), Object.keys(registry.layouts));
const ctx = { pages: registry.pages, layouts: registry.layouts, routeIdMap: routeIds.routeIdMap } as any;

afterEach(() => { guardLog.length = 0; });

describe('optional segment translation', () => {
  it('translates a directory or a file to an optional last parameter', () => {
    expect(filePathToHttpRoute(postsPath)).toBe('/posts/:id?');
    expect(filePathToHttpRoute(notesPath)).toBe('/notes/:id?');
    expect(filePathToHttpRoute('/src/pages/(shop)/teams/[team]/[[tab]].ts')).toBe('/teams/:team/:tab?');
    expect(filePathToHttpRoute('/src/pages/[[page]].ts')).toBe('/:page?');
    expect(filePathToHttpRoute('/src/pages/posts/[[id]]/layout.ts'.replace(/\/layout\.ts$/, '/index.ts'))).toBe('/posts/:id?');
    expect(filePathToRoutePath(postsPath)).toBe('/posts/[[id]]');
    expect(requiredRoutePattern('/posts/:id?')).toBe('/posts/:id');
    expect(requiredRoutePattern('/posts/:id')).toBe('/posts/:id');
  });

  it.each([
    ['/src/pages/docs/[[...slug]]/index.ts', /optional catch-all segment/],
    ['/src/pages/[[lang]]/about.ts', /not the last segment/],
    ['/src/pages/posts/[[id]]/edit/index.ts', /not the last segment/],
    ['/src/pages/posts/[[id]]/404/index.ts', /not the last segment/],
    ['/src/pages/[[a]]/[[b]].ts', /more than one optional segment/],
    ['/src/pages/posts/[[id]]-draft.ts', /malformed optional segment/],
    ['/src/pages/posts/[[id].ts', /malformed optional segment/],
  ])('refuses %s', (file, reason) => {
    for (const run of [() => filePathToHttpRoute(file), () => resolvePageRouteFiles([file])]) {
      expect(run).toThrowError(expect.objectContaining({ code: 'COSSACK_ROUTE_PATTERN_UNSUPPORTED', message: expect.stringMatching(reason) }));
      expect(run).toThrow(/COSSACK_ROUTE_PATTERN_UNSUPPORTED.*one optional \[\[name\]\] as the last segment/);
    }
  });
});

describe('optional segment precedence and conflicts', () => {
  it('registers the index and literal siblings before the optional page', () => {
    const files = [notesPath, notesIndexPath, newNotePath, '/src/pages/notes/[...rest].ts'];
    const order = [...files].sort((a, b) => compareHttpRoutes(filePathToHttpRoute(a), filePathToHttpRoute(b)));
    expect(order).toEqual([notesIndexPath, newNotePath, notesPath, '/src/pages/notes/[...rest].ts']);
    // The index page and the optional page are different routes: both stay.
    expect(resolvePageRouteFiles([notesPath, notesIndexPath])).toEqual([notesPath, notesIndexPath].sort());
  });

  it('reports a sibling [id] as a duplicate route, and prefers the file with fewer groups', () => {
    expect(() => resolvePageRouteFiles([postsPath, '/src/pages/posts/[id]/index.ts'])).toThrow(/Duplicate page route "\/posts\/:param"/);
    expect(() => resolvePageRouteFiles([postsPath, '/src/pages/posts/[[slug]].ts'])).toThrow(/Duplicate page route/);
    expect(resolvePageRouteFiles([postsPath, '/src/pages/(blog)/posts/[id].ts'])).toEqual([postsPath]);
  });

  it('matches URLs like the router', () => {
    const match = createRouteMatcher([postsPath, notesPath, notesIndexPath, newNotePath, '/src/pages/[[page]].ts', '/src/pages/index.ts']);
    expect(match('/posts')).toBe(postsPath);
    expect(match('/posts/')).toBe(postsPath);
    expect(match('/posts/42')).toBe(postsPath);
    expect(match('/posts/42/more')).toBeNull();
    expect(match('/postsx')).toBe('/src/pages/[[page]].ts');
    expect(match('/notes')).toBe(notesIndexPath);
    expect(match('/notes/new')).toBe(newNotePath);
    expect(match('/notes/7')).toBe(notesPath);
    expect(match('/')).toBe('/src/pages/index.ts');
    expect(createRouteMatcher(['/src/pages/[[page]].ts'])('/')).toBe('/src/pages/[[page]].ts');
  });

  it('resolves the 404 boundary of URLs below an optional page', () => {
    const root = '/src/pages/404/index.ts';
    const posts = '/src/pages/posts/404/index.ts';
    const resolve = createNotFoundResolver([root, posts, postsPath, notesPath]);
    expect(resolve('/posts/42/missing')).toMatchObject({ path: posts, ambiguous: false });
    expect(resolve('/notes/7/missing')).toMatchObject({ path: root, params: { id: '7' } });
    expect(resolve('/unknown')).toMatchObject({ path: root, params: {} });
  });

  it('reserves a transport path that the optional page would answer without its segment', () => {
    expect(findReservedTransportPath(filePathToHttpRoute('/src/pages/crpc/[[id]].ts'))?.path).toBe('/crpc');
    expect(findReservedTransportPath(filePathToHttpRoute('/src/pages/upload/[[id]]/index.ts'))?.path).toBe('/upload');
    expect(findReservedTransportPath(filePathToHttpRoute('/src/pages/ws/[[id]].ts'))?.path).toBe('/ws');
    expect(findReservedTransportPath('/:page?')).toBeUndefined();
    expect(findReservedTransportPath('/posts/:id?')).toBeUndefined();
  });
});

describe('optional segment manifest and generated routes', () => {
  const keys = Object.keys(registry.pages);
  const manifest = buildRoutesManifest(keys, [], computeRouteIds(keys, []));

  it('describes the parameter as optional', () => {
    expect(manifest.routes.find(route => route.filePath === postsPath)).toMatchObject({
      name: '/posts/[[id]]', pattern: '/posts/:id?', kind: 'page', addressable: true,
      parameters: [{ name: 'id', catchAll: false, optional: true }],
    });
    expect(routeIds.routePathToFilePathMap.get('/posts/[[id]]')).toBe(postsPath);
  });

  it('generates a route builder that accepts both URLs', async () => {
    const source = renderRouteSource(manifest);
    expect(source).toContain('"/posts/[[id]]": "/posts/:id?"');
    const { createRouteBuilder } = await import('@cossackframework/core/routes');
    const patterns = Object.fromEntries(manifest.routes.map(route => [route.name, route.pattern]));
    const routes = (createRouteBuilder as (registry: Record<string, string>) => (...args: any[]) => string)(patterns);
    expect(routes('/posts/[[id]]')).toBe('/posts');
    expect(routes('/posts/[[id]]', { id: '42' })).toBe('/posts/42');
  });

  it('resolves static paths with and without the parameter', () => {
    expect(resolveStaticRoutePath('/posts/[[id]]', {})).toBe('/posts');
    expect(resolveStaticRoutePath('/posts/[[id]]', { id: '42' })).toBe('/posts/42');
    expect(resolveStaticRoutePath('/posts/:id?', { id: '42' })).toBe('/posts/42');
    expect(resolveStaticRoutePath('/teams/[team]/[[tab]]', { team: 'core' })).toBe('/teams/core');
    expect(resolveStaticRoutePath('/teams/[team]/[[tab]]', { team: 'core', tab: 'members' })).toBe('/teams/core/members');
    expect(resolveStaticRoutePath('/[[page]]', {})).toBe('/');
    expect(() => resolveStaticRoutePath('/posts/[[id]]', { id: '' })).toThrow(/Missing static parameter id/);
    expect(() => resolveStaticRoutePath('/teams/[team]/[[tab]]', {})).toThrow(/Missing static parameter team/);
  });
});

describe('optional segment requests', () => {
  const get = async (path: string) => {
    const response = await createApp().request(path, { headers: { accept: 'text/html' } }, { APP_URL: 'http://localhost' } as any);
    return { status: response.status, text: await response.text(), guards: guardLog.splice(0) };
  };

  it('Hono leaves the parameter undefined on the URL without the segment', async () => {
    const app = new Hono();
    app.get('/posts/:id?', c => c.json({ id: c.req.param('id') ?? null, all: c.req.param() }));
    expect(await (await app.request('/posts')).json()).toEqual({ id: null, all: {} });
    expect(await (await app.request('/posts/42')).json()).toEqual({ id: '42', all: { id: '42' } });
    expect((await app.request('/posts/42/more')).status).toBe(404);
  });

  it('renders the page with and without the segment, guards included', async () => {
    const without = await get('/posts');
    expect(without.status).toBe(200);
    expect(without.text).toContain('data-id="none"');
    expect(without.guards).toEqual(['posts:-']);
    const withId = await get('/posts/42');
    expect(withId.status).toBe(200);
    expect(withId.text).toContain('data-id="42"');
    expect(withId.guards).toEqual(['posts:42']);
    expect((await get('/posts/42/more')).status).toBe(404);
  });

  it('gives the URL without the segment to a sibling index page', async () => {
    const index = await get('/notes');
    expect(index.text).toContain('data-page="notes-index"');
    expect(index.guards).toEqual([]);
    expect((await get('/notes/new')).text).toContain('data-page="notes-new"');
    const note = await get('/notes/7');
    expect(note.text).toContain('data-page="notes"');
    expect(note.text).toContain('data-id="7"');
    expect(note.guards).toEqual(['notes:7']);
  });

  it('checks transport params against both URLs', () => {
    expect(checkRouteParams(postsPath, {})).toEqual({});
    expect(checkRouteParams(postsPath, { id: '42' })).toEqual({ id: '42' });
    expect(checkRouteParams(postsPath, { id: '' })).toBeUndefined();
    expect(checkRouteParams(postsPath, { other: 'x' })).toBeUndefined();
    expect(checkRouteParams(postsPath, { id: '42', other: 'x' })).toBeUndefined();
    expect(checkPageRouteParams(ctx, postsPath, {})).toEqual({});
    expect(checkPageRouteParams(ctx, postsPath, { id: '42' })).toEqual({ id: '42' });
    // The router gives `/notes` and `/notes/new` to the sibling pages.
    expect(checkPageRouteParams(ctx, notesPath, {})).toBeUndefined();
    expect(checkPageRouteParams(ctx, notesPath, { id: 'new' })).toBeUndefined();
    expect(checkPageRouteParams(ctx, notesPath, { id: '7' })).toEqual({ id: '7' });
    expect(checkPageRouteParams(ctx, notesIndexPath, {})).toEqual({});
  });

  it('runs a server method for both URLs and refuses the sibling URL', async () => {
    const call = async (path: string, pageParams: unknown) => {
      const response = await createApp().request('/crpc', {
        method: 'POST', headers: { origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: [], state: {}, componentRouteId: routeIds.routePathToIdMap.get(path), action: 'current', pageParams }),
      }, { APP_URL: 'http://localhost' } as any);
      return { status: response.status, body: await response.json() as any, guards: guardLog.splice(0) };
    };
    expect(await call(postsPath, {})).toMatchObject({ status: 200, body: { _cossack_return: null }, guards: ['posts:-'] });
    expect(await call(postsPath, { id: '42' })).toMatchObject({ status: 200, body: { _cossack_return: '42' }, guards: ['posts:42'] });
    expect(await call(notesPath, {})).toMatchObject({ status: 400, body: { code: 'COSSACK_RPC_REQUEST_INVALID' }, guards: [] });
  });
});
