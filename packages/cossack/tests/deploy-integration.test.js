import { afterEach, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { scaffoldLinkedApp } from './fixtures/linked-app.js';
import { useAppDurableObject } from './fixtures/generated-app.js';
import { deployCommand } from '../src/commands/deploy.js';
import { createTestHarness } from './fixtures/test-harness.js';
import { readRpcStream } from '../../core/dist/index.js';
import { writeWorkerRpcAcceptance, checkWorkerRpcAcceptance } from './fixtures/worker-rpc-acceptance.js';
import { writeWorkerOptimisticSocket, checkWorkerOptimisticSocket } from './fixtures/worker-optimistic-socket.js';
import { writeWorkerOptimisticSse, checkWorkerOptimisticSse } from './fixtures/worker-optimistic-sse.js';
import { writeWorkerOptimisticStreams, checkWorkerOptimisticStreams } from './fixtures/worker-optimistic-streams.js';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
let parent;
afterEach(async () => {
  vi.restoreAllMocks(); vi.unstubAllEnvs();
  if (parent) await fs.rm(parent, { recursive: true, force: true });
});

// This includes a generated build and a large schema/policy matrix with real D1
// audit reads. Its overall budget is separate from the 500 ms abort fixture.
it('builds a generated staging app and validates deployment without uploading', async () => {
  vi.stubEnv('VITEST', '');
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('WRANGLER_SEND_METRICS', 'false');
  parent = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-deploy-integration-'));
  // Keep Vite's temporary config module inside this fixture so package imports
  // resolve from this project, using the installed workspace dependencies.
  const projectDir = await scaffoldLinkedApp(parent, { adapter: 'cloudflare', packages: ['framework', 'core', 'renderer', 'auth', 'database', 'ui', 'scaffold'] });
  await fs.mkdir(path.join(projectDir, 'src/services'), { recursive: true });
  await fs.writeFile(path.join(projectDir, 'src/services/RenderCounter.ts'), `
    import { CossackService, Service, State } from '@cossackframework/core';
    @Service()
    export class RenderCounter extends CossackService<{ APP_URL: string }> {
      @State() count = 0;
      @State() target = '';
      record() { this.count++; this.target = this.env.APP_URL + this.c.req.path; }
    }
  `);
  await fs.writeFile(path.join(projectDir, 'src/pages/layout.ts'), `
    import { Cossack, Inject, Page } from '@cossackframework/core';
    import { html } from '@cossackframework/renderer';
    import { RenderCounter } from '../services/RenderCounter';
    @Page({ services: [RenderCounter] })
    export default class Layout extends Cossack {
      @Inject(RenderCounter) counter!: RenderCounter;
      render() { return html\`<aside>render count: \${this.counter.count}</aside>\${this.children}\`; }
    }
  `);
  const homeSource = `
    import { Cossack, Inject, Page } from '@cossackframework/core';
    import { html } from '@cossackframework/renderer';
    import { RenderCounter } from '../services/RenderCounter';
    @Page({ transport: 'http', ssg: true })
    export default class Home extends Cossack {
      @Inject(RenderCounter) counter!: RenderCounter;
      async init() { this.counter.record(); }
      render() { return html\`<main>Welcome to Cossack: \${this.counter.target}</main>\`; }
    }
  `;
  await fs.writeFile(path.join(projectDir, 'src/pages/index.ts'), homeSource);
  await fs.mkdir(path.join(projectDir, 'src/pages/live'));
  await fs.writeFile(path.join(projectDir, 'src/pages/live/index.ts'), homeSource
    .replace('ssg: true', 'ssg: false').replace("'../services/RenderCounter'", "'../../services/RenderCounter'"));
  await fs.mkdir(path.join(projectDir, 'src/pages/stream'));
  await fs.writeFile(path.join(projectDir, 'src/pages/stream/index.ts'), `
    import { Cossack, ClientVisibleError, getRequestContext, Inject, Page, Server, State } from '@cossackframework/core';
    import { html } from '@cossackframework/renderer';
    import { config } from '@cossackframework/framework/config';
    import { sql } from '@cossackframework/database';
    import { RenderCounter } from '../../services/RenderCounter';
    let runs = 0;
    let closed = 0;
    @Page({ transport: 'sse' })
    export default class StreamPage extends Cossack {
      @Inject(RenderCounter) counter!: RenderCounter;
      @State() count = 0;
      render() { return html\`<main>streaming</main>\`; }
      @Server()
      async *generate() {
        runs++;
        try {
          for (let step = 0; step < 2; step++) {
            await new Promise(resolve => setTimeout(resolve, 1));
            this.count++;
            this.counter.record();
            const query = await sql\`SELECT \${this.count} AS value\`;
            yield { dbCount: query.rows[0].value, count: this.count, serviceCount: this.counter.count, run: runs,
              url: config('app.url'), path: getRequestContext()?.req.path };
          }
          return 'complete';
        } finally { closed++; }
      }
      @Server()
      status() { return { runs, closed }; }
      @Server()
      async *slow() {
        runs++;
        try { yield 'started'; await new Promise(resolve => setTimeout(resolve, 200)); yield 'late'; }
        finally { closed++; }
      }
      @Server()
      async *fail() { yield 'started'; throw new ClientVisibleError('Prompt is required'); }
    }
  `);
  await fs.writeFile(path.join(projectDir, 'src/auth.ts'), `
    import { getCookie, setCookie } from 'hono/cookie';
    import { createAuth } from '@cossackframework/auth';
    import { sql } from '@cossackframework/database';

    export interface DemoUser { id: string; email: string; tenant: string }

    async function sessionFingerprint(value: string) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
      return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }

    export async function ensureSchema() {
      await sql\`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL, password_hash TEXT NOT NULL)\`;
      await sql\`CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, realtime_fingerprint TEXT NOT NULL)\`;
      await sql\`INSERT OR IGNORE INTO users VALUES ('u1', 'ada@example.test', 'pw-trusted')\`;
    }

    export const auth = createAuth({
      extractSessionId: c => getCookie(c, 'session_id'),
      validateSessionId: async id => {
        await ensureSchema();
        const rows = await sql\`SELECT user_id FROM sessions WHERE id = \${id} AND expires_at > unixepoch()\`;
        return rows.rows[0]?.user_id ?? null;
      },
      resolveUserById: async id => {
        const rows = await sql\`SELECT id, email FROM users WHERE id = \${id}\`;
        return rows.rows[0] ? {...rows.rows[0],tenant:'t1'} : null;
      },
      realtime: {
        key: 'test.session',
        capture: async sessionId => ({ fingerprint: await sessionFingerprint(sessionId) }),
        validate: async data => {
          if (!data || typeof data !== 'object' || typeof data.fingerprint !== 'string') return null;
          const rows = await sql\`SELECT user_id FROM sessions WHERE realtime_fingerprint = \${data.fingerprint} AND expires_at > unixepoch()\`;
          return rows.rows[0]?.user_id ?? null;
        },
      },
      createSession: async (user, c) => {
        const id = crypto.randomUUID();
        await sql\`INSERT INTO sessions VALUES (\${id}, \${user.id}, unixepoch() + 3600, \${await sessionFingerprint(id)})\`;
        const headers = new Headers();
        setCookie(c, 'session_id', id, { httpOnly: true, path: '/', sameSite: 'Lax', maxAge: 3600 });
        headers.append('Set-Cookie', c.res.headers.getSetCookie().at(-1) ?? '');
        return { headers };
      },
    });
  `);
  await fs.mkdir(path.join(projectDir, 'src/pages/api/auth'), { recursive: true });
  await fs.mkdir(path.join(projectDir, 'src/migrations'), { recursive: true });
  await fs.writeFile(path.join(projectDir, 'src/migrations/0001_create_notes.ts'), `
    import type { Migration } from '@cossackframework/database';
    export default {
      name: '0001_create_notes',
      up({ orm, schema }) {
        schema.raw(orm.sql.unsafe(
          'CREATE TABLE notes (id VARCHAR(191) PRIMARY KEY, body TEXT NOT NULL, created_at VARCHAR(32) NOT NULL)',
        ));
      },
      down({ schema }) { schema.dropTable('notes'); },
    } satisfies Migration;
  `);
  await fs.mkdir(path.join(projectDir, 'src/pages/api/db'), { recursive: true });
  await fs.writeFile(path.join(projectDir, 'src/pages/api/db/migrate.ts'), `
    import { MigrationRunner, sql } from '@cossackframework/database';
    import { getRequestContext } from '@cossackframework/core';
    import migration from '../../../migrations/0001_create_notes';
    export const POST = async c => {
      const orm = c.get('orm');
      const runner = new MigrationRunner(orm, [migration]);
      const applied = await runner.up();
      const history = await runner.applied();
      let note = null;
      if (applied.length) {
        note = crypto.randomUUID();
        await sql\`INSERT INTO notes VALUES (\${note}, 'migrated through the artifact', 'now')\`;
      }
      return c.json({ applied, history: history.map(entry => entry.name), note });
    };
    export const GET = async c => {
      const rows = await sql\`SELECT id, body FROM notes\`;
      return c.json({ count: rows.rows.length });
    };
  `);
  await fs.writeFile(path.join(projectDir, 'src/pages/api/auth/login.ts'), `
    import { sql } from '@cossackframework/database';
    import { auth, ensureSchema } from '../../../auth';
    export const POST = auth.createLoginHandler({
      validateCredentials: async credentials => {
        const { email, password } = credentials ?? {};
        await ensureSchema();
        const rows = await sql\`SELECT id, email FROM users WHERE email = \${email} AND password_hash = \${password}\`;
        return rows.rows[0] ?? null;
      },
    });
  `);
  await fs.mkdir(path.join(projectDir, 'src/pages/shared'));
  await fs.mkdir(path.join(projectDir, 'src/pages/me'));
  await fs.writeFile(path.join(projectDir, 'src/pages/me/index.ts'), `
    import { Cossack, getRequestContext, Page, State } from '@cossackframework/core';
    import { html } from '@cossackframework/renderer';
    @Page({ transport: 'http' })
    export default class MePage extends Cossack {
      @State() email = 'guest';
      async init() { this.email = getRequestContext()?.get('user')?.email ?? 'guest'; }
      render() { return html\`<main>signed in as \${this.email}</main>\`; }
    }
  `);
  await fs.writeFile(path.join(projectDir, 'src/pages/shared/index.ts'), `
    import { Cossack, getRequestContext, Page, Server, State } from '@cossackframework/core';
    import { html } from '@cossackframework/renderer';
    @Page({ transport: 'sse' })
    export default class SharedCounter extends Cossack {
      @State() count = 0;
      render() { return html\`<main>shared \${this.count}</main>\`; }
      @Server()
      async increment() { this.count++; return this.count; }
      @Server()
      async goHome() { this.count++; getRequestContext()?.header('Location', '/shared'); return 'redirected'; }
      @Server()
      async ping() { this.broadcastEvent('shared:ping', this.count); return 'sent'; }
    }
  `);
  await fs.mkdir(path.join(projectDir, 'src/pages/(private)/private'), { recursive: true });
  await fs.writeFile(path.join(projectDir, 'src/pages/(private)/layout.ts'), `
    import { Cossack, Page } from '@cossackframework/core';
    import { html } from '@cossackframework/renderer';
    @Page({ middlewares: [async (c, next) => {
      if (c.req.header('x-group-access') !== 'yes') return c.text('layout denied', 401);
      await next(); c.header('x-layout-policy', 'ran');
    }] })
    export default class PrivateLayout extends Cossack { render() { return html\`\${this.children}\`; } }
  `);
  await fs.writeFile(path.join(projectDir, 'src/pages/(private)/private/index.ts'), `
    import { Cossack, Page } from '@cossackframework/core';
    import { html } from '@cossackframework/renderer';
    @Page({ middlewares: [async (c, next) => {
      if (c.req.header('x-role') !== 'admin') return c.text('page denied', 403);
      await next(); c.header('x-page-policy', 'ran');
    }] })
    export default class PrivatePage extends Cossack { render() { return html\`<main>private SSR</main>\`; } }
  `);
  await fs.writeFile(path.join(projectDir, 'src/bootstrap/middlewares.ts'), `
    import type { MiddlewareHandler } from 'hono';
    import { AsyncLocalStorage } from 'node:async_hooks';
    import { createORM } from '@cossackframework/database';
    import { createAsyncLocalScope } from '@cossackframework/database/adapter';
    import { d1 } from '@cossackframework/database/cloudflare';
    import { ormMiddleware } from '@cossackframework/database/cossack';
    import { auth } from '../auth';
    const database = ormMiddleware(async c => {
      const adapter = await d1(c.env.DB);
      return createORM({ adapter: { ...adapter, scope: createAsyncLocalScope(new AsyncLocalStorage()) }, entities: [] });
    });
    const middlewares: MiddlewareHandler[] = [
      async (c, next) => {
        if (c.req.path.startsWith('/guarded') && c.req.header('x-role') !== 'admin') return c.text('global denied', 401);
        const path = c.req.path;
        const needsDatabase = path.startsWith('/ws/') || path.startsWith('/sse/') || path === '/crpc' || path === '/upload' || path.startsWith('/api/auth') || path.startsWith('/api/db') || path.startsWith('/api/rpc-check') || path.startsWith('/rpc-check') || path.startsWith('/api/rpc-policy') || path.startsWith('/rpc-policy') || path.startsWith('/me') || path.startsWith('/shared') || path.startsWith('/resource-check');
        if (needsDatabase) await database(c, next);
        else await next();
        c.header('x-worker-pipeline', 'ran');
      },
      auth.middleware,
      async (c, next) => {
        if (c.req.path.startsWith('/me') && !c.get('user')) return c.text('authentication required', 401);
        await next();
      },
    ];
    export default middlewares;
  `);
  for (const [directory, body] of [['private', 'private static body'], ['guarded', 'guarded static body']]) {
    await fs.mkdir(path.join(projectDir, 'public', directory), { recursive: true });
    await fs.writeFile(path.join(projectDir, 'public', directory, 'index.html'), `<main>${body}</main>`);
    await fs.writeFile(path.join(projectDir, 'public', directory, 'record.txt'), `${body} file`);
  }
  await writeWorkerRpcAcceptance(projectDir);
  await writeWorkerOptimisticSocket(projectDir);
  await writeWorkerOptimisticSse(projectDir);
  await writeWorkerOptimisticStreams(projectDir);
  // The generated app already binds COSSACK_OBJECT to AppDurableObject; point
  // that binding and its migration at the fixture's subclass instead of adding
  // a second binding or migration for the same name.
  await useAppDurableObject(projectDir, 'SocketRecoveryObject');
  const configPath = path.join(projectDir, 'wrangler.jsonc');
  const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
  config.env = { staging: {
    vars: { APP_URL: 'https://staging.example.test', APP_LOCALE: 'en' }, secrets: config.secrets,
    // Synthetic ID for local dry-run validation only; no remote resource exists
    // and this test does not upload or check account access.
    d1_databases: [{ binding: 'DB', database_name: 'stream-test-database',
      database_id: '12345678-1234-1234-1234-123456789012' }],
    // Cloudflare environments do not inherit bindings; both Durable Objects
    // must be re-declared for staging, with the same classes as the top level,
    // or the built Worker loses them and `cossack deploy` refuses the config.
    durable_objects: { bindings: config.durable_objects.bindings },
  } };
  await fs.writeFile(configPath, JSON.stringify(config));
  await fs.copyFile(path.join(projectDir, '.dev.vars'), path.join(projectDir, '.dev.vars.staging'));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const exitCode = await deployCommand([], {
    cwd: projectDir, flags: { env: 'staging', json: true }, dryRun: true,
  });
  const result = JSON.parse(log.mock.calls[0][0]);
  if (result.data?.steps?.some(step => step.name === 'build' && step.exitCode !== 0)) {
    // Retain the machine-output assertion, but surface compiler diagnostics
    // when authoring a generated fixture fails its real Vite build.
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    try {
      await promisify(execFile)(process.execPath, [path.join(repository, 'node_modules/vite/bin/vite.js'), 'build'], {
        cwd: projectDir, env: { ...process.env, CLOUDFLARE_ENV: 'staging' }, maxBuffer: 4 * 1024 * 1024,
      });
    } catch (error) { throw new Error(`${error.stdout}\n${error.stderr}`); }
  }
  expect(exitCode, JSON.stringify(result.diagnostics)).toBe(0);
  expect(log).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({ ok: true, data: {
    environment: 'staging', worker: 'app-staging', dryRun: true,
    steps: [{ name: 'types', exitCode: 0 }, { name: 'build', exitCode: 0 }, { name: 'deploy', exitCode: 0 }],
  } });
  const artifact = JSON.parse(await fs.readFile(result.data.artifact, 'utf8'));
  expect(artifact.vars.APP_URL).toBe('https://staging.example.test');
  expect(artifact.vars).not.toHaveProperty('APP_SECRET');
  expect(await fs.readFile(path.join(projectDir, 'worker-configuration.d.ts'), 'utf8')).toContain('APP_SECRET');
  // The generated pattern survives the Cloudflare Vite plugin's artifact copy.
  expect(artifact.assets.run_worker_first).toEqual(['/*', '!/assets/*']);
  // A static page answers at its route, without a redirect to a trailing slash.
  expect(artifact.assets.html_handling).toBe('drop-trailing-slash');
  const staticHome = await fs.readFile(path.join(projectDir, 'dist/client/index.html'), 'utf8');
  const clientScripts=await fs.readdir(path.join(projectDir,'dist/client/assets'));
  for(const file of clientScripts.filter(file=>file.endsWith('.js'))){
    const code=await fs.readFile(path.join(projectDir,'dist/client/assets',file),'utf8');
    expect(code).not.toContain('PRIVATE_RESOURCE_POLICY_SENTINEL');expect(code).not.toContain('policy_posts');
    expect(code).not.toContain('PRIVATE_SCHEMA_REFINEMENT_SENTINEL');
    expect(code).not.toContain('PRIVATE_RESOURCE_FAILURE_SENTINEL');
    expect(code).not.toContain('PRIVATE_PUBLIC_POLICY_EXCEPTION');
    expect(code).not.toContain('socket_counter'); expect(code).not.toContain('socket_operations');
    expect(code).not.toContain('optimistic_sse_counter'); expect(code).not.toContain('optimistic_sse_operations');
    expect(code).not.toContain('optimistic_stream_audit');
    expect(code).not.toContain('optimistic_example_counter');
  }
  expect(staticHome).not.toContain('ssg-user');
  const readHydration = output => JSON.parse(output.match(/window\.__INITIAL_STATE__\s*=\s*(.*?)<\/script>/s)[1]);
  expect(readHydration(staticHome)._layout_stack[0].state.services).toEqual({
    '0': { count: 1, target: 'https://staging.example.test/' },
  });
  // Run the actual generated, built Worker with its asset routing under
  // workerd. No remote bindings, account calls, or uploads are involved.
  const server = createTestHarness({ root: projectDir, workers: [{ configPath: result.data.artifact }] });
  try {
    const { url: serverUrl } = await server.listen();
    const home = await server.fetch('/');
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('Welcome to Cossack');
    expect(home.headers.get('x-worker-pipeline')).toBe('ran');
    // The same published layout service must work in real SSR as well as the
    // Node build renderer; separate requests cannot inherit service mutations.
    for (let request = 0; request < 2; request++) {
      const live = await server.fetch('/live');
      expect(live.status).toBe(200);
      expect(readHydration(await live.text())._layout_stack[0].state.services).toEqual({
        '0': { count: 1, target: 'https://staging.example.test/live' },
      });
    }
    const streamPage = await server.fetch('/stream');
    const streamState = readHydration(await streamPage.text());
    const invoke = action => server.fetch('/crpc', {
      method: 'POST', headers: { origin: serverUrl.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ componentRouteId: streamState.componentRouteId, scopeKey: streamState.scopeKey, action, payload: [] }),
    });
    const action = await invoke('generate');
    expect(action.status).toBe(200);
    const frames = [];
    for await (const frame of readRpcStream(action)) frames.push(frame);
    expect(frames).toMatchObject([
      { type: 'yield', state: { count: 1 }, value: { dbCount: 1, count: 1, serviceCount: 1, run: 1, url: 'https://staging.example.test', path: '/crpc' } },
      { type: 'yield', state: { count: 2 }, value: { dbCount: 2, count: 2, serviceCount: 2, run: 1 } },
      { type: 'done', value: 'complete', state: { count: 2 } },
    ]);
    expect(new Set(frames.map(frame => frame.requestId)).size).toBe(1);
    expect(frames[0].requestId).toBe(action.headers.get('X-Cossack-Request-Id'));
    expect((await (await invoke('status')).json())._cossack_return).toEqual({ runs: 1, closed: 1 });
    const failedAction = await invoke('fail');
    const failedFrames = [];
    for await (const frame of readRpcStream(failedAction)) failedFrames.push(frame);
    expect(failedFrames.at(-1)).toMatchObject({ type: 'error', code: 'COSSACK_RPC_CLIENT_ERROR', message: 'Prompt is required' });
    // Exercise cancellation through the real HTTP listener, including a
    // generator awaiting request-local I/O when the browser disconnects.
    const slow = await fetch(new URL('/crpc', serverUrl), {
      method: 'POST', headers: { origin: serverUrl.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ componentRouteId: streamState.componentRouteId, scopeKey: streamState.scopeKey, action: 'slow', payload: [] }),
    });
    expect(slow.status).toBe(200);
    const slowReader = slow.body.getReader();
    expect(new TextDecoder().decode((await slowReader.read()).value)).toContain('started');
    await slowReader.cancel();
    await vi.waitFor(async () => {
      expect((await (await invoke('status')).json())._cossack_return).toEqual({ runs: 2, closed: 2 });
    }, { timeout: 2000, interval: 50 });
    // The distributed SSE coordinator now backs every `transport: 'sse'` page.
    // Shared scope state survives across separate HTTP requests and workers;
    // SSR renders the authoritative snapshot instead of resetting it.
    const sharedPage = await server.fetch('/shared');
    const sharedState = readHydration(await sharedPage.text());
    expect(sharedPage.status).toBe(200);
    expect(sharedState.public).toEqual({ count: 0 });
    const sharedInvoke = (action, state) => server.fetch('/crpc', {
      method: 'POST', headers: { origin: serverUrl.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ componentRouteId: sharedState.componentRouteId, scopeKey: sharedState.scopeKey,
        action, payload: [], ...(state === undefined ? {} : { state }) }),
    });
    expect((await (await sharedInvoke('increment')).json())._cossack_return).toBe(1);
    // A stale browser snapshot (count: 0) cannot overwrite the authoritative
    // scope state (count: 1): the mutation continues from the coordinator.
    expect((await (await sharedInvoke('increment', { count: 0 })).json())._cossack_return).toBe(2);
    // Redirects through the coordinator still return the JSON contract, with the method's value.
    expect(await (await sharedInvoke('goHome')).json()).toEqual({ _cossack_redirect: '/shared', _cossack_return: 'redirected' });
    const reRendered = await server.fetch('/shared');
    expect(readHydration(await reRendered.text()).public).toEqual({ count: 3 });
    // Subscriptions receive bounded incremental events with cursor ids, and
    // EventSource-style reconnects resume from Last-Event-ID.
    const subscribe = async (headers = {}) => {
      const stream = await fetch(new URL(`/sse/${sharedState.componentRouteId}?scopeKey=${encodeURIComponent(sharedState.scopeKey)}`, serverUrl), { headers });
      expect(stream.status).toBe(200);
      return stream.body.getReader();
    };
    const parseSseBlock = block => {
      const parsed = { event: '', id: undefined, data: '' };
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) parsed.event = line.slice(7);
        if (line.startsWith('id: ')) parsed.id = Number(line.slice(4));
        if (line.startsWith('data: ')) parsed.data = line.slice(6);
      }
      return parsed;
    };
    // Lossless SSE reader: chunks may split events, and a timed-out poll must
    // never orphan an in-flight read (its chunk would be dropped).
    const sseReader = reader => {
      const decoder = new TextDecoder();
      let text = '';
      let pending = null;
      const nextChunk = () => pending ??= reader.read().then(
        chunk => { pending = null; return chunk; },
        error => { pending = null; throw error; });
      const completeEvents = () => text.slice(0, text.lastIndexOf('\n\n') + 2)
        .split('\n\n').filter(Boolean).map(parseSseBlock).filter(parsed => parsed.event);
      return async function readUntil(predicate, timeout = 4000) {
        const deadline = Date.now() + timeout;
        while (true) {
          const found = completeEvents().filter(predicate);
          if (found.length) return found.at(-1);
          if (Date.now() >= deadline) {
            throw new Error(`Timed out waiting for SSE events; received: ${JSON.stringify(text)}`);
          }
          const chunk = await Promise.race([
            nextChunk(),
            new Promise(resolve => setTimeout(() => resolve(undefined), deadline - Date.now())),
          ]);
          if (chunk?.value) text += decoder.decode(chunk.value, { stream: true });
        }
      };
    };
    let reader = await subscribe();
    let readUntil = sseReader(reader);
    const isCount = value => parsed =>
      parsed.event === 'state-update' && JSON.parse(parsed.data).count === value;
    const initial = await readUntil(isCount(3));
    expect(initial.id).toBeGreaterThanOrEqual(1);
    expect((await (await sharedInvoke('increment')).json())._cossack_return).toBe(4);
    const update = await readUntil(isCount(4));
    expect(update.id).toBeGreaterThan(initial.id);
    // Component broadcasts fan out to every subscriber through the coordinator.
    expect((await (await sharedInvoke('ping')).json())._cossack_return).toBe('sent');
    const broadcast = await readUntil(parsed => parsed.event === 'event'
      && JSON.parse(parsed.data).eventName === 'shared:ping');
    expect(JSON.parse(broadcast.data)).toEqual({ eventName: 'shared:ping', payload: [4] });
    await reader.cancel();
    // Reconnect from the last delivered cursor: fresh snapshot, no replay of
    // events the client already observed.
    reader = await subscribe({ 'Last-Event-ID': String(update.id) });
    readUntil = sseReader(reader);
    const resumed = await readUntil(isCount(4));
    expect(resumed.id).toBeGreaterThanOrEqual(update.id);
    expect(JSON.parse(resumed.data)).toMatchObject({ count: 4 });
    await reader.cancel();
    // Credentials authentication through the built artifact: D1-backed
    // sessions, protected routes, and authenticated SSE scope isolation.
    const login = (email, password) => server.fetch('/api/auth/login', {
      method: 'POST', headers: { origin: serverUrl.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    expect((await login('ada@example.test', 'wrong')).status).toBe(401);
    const accepted = await login('ada@example.test', 'pw-trusted');
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ success: true });
    const cookie = accepted.headers.getSetCookie().find(value => value.startsWith('session_id='));
    expect(cookie).toBeDefined();
    await checkWorkerOptimisticStreams(server, serverUrl, cookie);
    await checkWorkerOptimisticSse(server, serverUrl, cookie);
    await checkWorkerRpcAcceptance(server, serverUrl, cookie, readHydration);
    expect((await server.fetch('/me', { redirect: 'manual' })).status).toBe(401);
    const me = await server.fetch('/me', { headers: { cookie } });
    expect(me.status).toBe(200);
    // SSR interleaves hydration markers inside the text node; assert the value.
    expect(await me.text()).toContain('ada@example.test');
    // The authenticated request joins its own SSE coordinator scope: state is
    // isolated from the anonymous scope used above.
    const authedShared = await server.fetch('/shared', { headers: { cookie } });
    const authedState = readHydration(await authedShared.text());
    expect(authedState.scopeKey).toBe('user:u1');
    await checkWorkerOptimisticSocket(server, serverUrl, cookie);
    const authedInvoke = action => server.fetch('/crpc', {
      method: 'POST', headers: { origin: serverUrl.origin, 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ componentRouteId: sharedState.componentRouteId, scopeKey: 'user:u1', action, payload: [] }),
    });
    expect((await (await authedInvoke('increment')).json())._cossack_return).toBe(1);
    const anonymousShared = await server.fetch('/shared');
    expect(readHydration(await anonymousShared.text()).public).toEqual({ count: 4 });
    // Migrations apply through the built artifact: the migration system runs
    // against the bound D1, records bookkeeping, and the schema serves data.
    const migrate = await server.fetch('/api/db/migrate', {
      method: 'POST', headers: { origin: serverUrl.origin, 'Content-Type': 'application/json' },
    });
    expect(migrate.status).toBe(200);
    const migrated = await migrate.json();
    expect(migrated.applied).toEqual(['0001_create_notes']);
    expect(migrated.history).toEqual(['0001_create_notes']);
    const notes = await server.fetch('/api/db/migrate');
    expect(await notes.json()).toEqual({ count: 1 });
    // Re-running applies nothing twice.
    const rerun = await (await server.fetch('/api/db/migrate', {
      method: 'POST', headers: { origin: serverUrl.origin, 'Content-Type': 'application/json' },
    })).json();
    expect(rerun.applied).toEqual([]);
    expect(rerun.history).toEqual(['0001_create_notes']);
    expect((await (await server.fetch('/api/db/migrate')).json()).count).toBe(1);
    for (const url of ['/private/', '/private/record.txt', '/private/index.html']) {
      const denied = await server.fetch(url, { redirect: 'manual' });
      expect(denied.status, url).toBe(401);
      expect(await denied.text()).toBe('layout denied');
      const member = await server.fetch(url, { redirect: 'manual', headers: { 'x-group-access': 'yes' } });
      expect(member.status, url).toBe(403);
      expect(await member.text()).toBe('page denied');
    }
    for (const url of ['/guarded/', '/guarded/index.html', '/guarded/record.txt']) {
      const denied = await server.fetch(url, { redirect: 'manual' });
      expect(denied.status, url).toBe(401);
      expect(await denied.text()).toBe('global denied');
    }
    const authorized = await server.fetch('/private/', { headers: { 'x-role': 'admin', 'x-group-access': 'yes' } });
    expect(authorized.status).toBe(200);
    // The route's own address answers with the page: only the trailing slash redirects.
    const allowed = { 'x-role': 'admin', 'x-group-access': 'yes' };
    expect((await server.fetch('/private', { redirect: 'manual', headers: allowed })).status).toBe(200);
    const slash = await server.fetch('/private/', { redirect: 'manual', headers: allowed });
    expect(slash.status).toBe(307);
    expect(new URL(slash.headers.get('location'), serverUrl).pathname).toBe('/private');
    expect(await authorized.text()).toContain('private static body');
    expect(authorized.headers.get('x-worker-pipeline')).toBe('ran');
    expect(authorized.headers.get('x-page-policy')).toBe('ran');
    expect(authorized.headers.get('x-layout-policy')).toBe('ran');
    // Hashed build output matches `!/assets/*`: Cloudflare serves it without
    // invoking the Worker, so global middleware does not run, and applies the
    // immutable caching rule from public/_headers.
    const clientManifest = JSON.parse(await fs.readFile(path.join(projectDir, 'dist/client/.vite/manifest.json'), 'utf8'));
    const clientFile = clientManifest['src/client/entry-client.ts'].file;
    expect(clientFile).toMatch(/^assets\/entry-client\.[\w-]{8,}\.js$/);
    for (const method of ['GET', 'HEAD']) {
      const client = await server.fetch(`/${clientFile}`, { method });
      expect(client.status, method).toBe(200);
      expect(client.headers.get('content-type')).toMatch(/^text\/javascript/);
      expect(client.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(client.headers.get('x-worker-pipeline')).toBeNull();
      if (method === 'GET') expect((await client.text()).length).toBeGreaterThan(0);
      else expect(await client.text()).toBe('');
    }
    // A missing file under the pattern stays with static assets: Cloudflare
    // returns its plain 404 and does not fall back to the Worker.
    const missingClient = await server.fetch('/assets/missing.00000000.js');
    expect(missingClient.status).toBe(404);
    expect(missingClient.headers.get('x-worker-pipeline')).toBeNull();
    expect(await missingClient.text()).toBe('');
  } catch(error) { log.mockRestore(); server.debug(); throw error; }
  finally { await server.close(); }
}, 180_000);
