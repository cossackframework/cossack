import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { cossack, sharedApps } from './fixtures/generated-app.js';

const project = sharedApps();
const servers = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise(resolve => { server.once('close', resolve); server.kill('SIGTERM'); })));
});

const run = async (root, args) => JSON.parse((await cossack(root, [...args, '--json']).catch(error => error)).stdout);

async function dev(root) {
  const server = spawn(process.execPath, [path.join(root, 'node_modules/cossack/bin/cossack.js'), 'dev', '--port', '0'],
    { cwd: root, env: { ...process.env, VITEST: '', NODE_ENV: '', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.push(server);
  let output = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { output += chunk; });
  const deadline = Date.now() + 60_000;
  while (!await fs.access(path.join(root, '.cossack/dev/server.json')).then(() => true, () => false)) {
    if (Date.now() > deadline || server.exitCode !== null) throw new Error(`The server did not start.\n${output}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

it.each([['node', 'sqlite'], ['cloudflare', 'd1']])('calls and reads a running %s application', async (runtime, database) => {
  const root = await project(runtime, ['dashboard'], { database });
  await fs.mkdir(path.join(root, 'src/pages/tasks'), { recursive: true });
  await fs.writeFile(path.join(root, 'src/pages/tasks/index.ts'), `import { Cossack, Page, Server, State } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { html } from '@cossackframework/renderer';

@Page()
export default class Tasks extends Cossack {
  @State() tasks: string[] = ['Write'];

  @Server({ input: input.object({ title: input.string({ minLength: 2 }) }) })
  async add({ title }: { title: string }) {
    console.log('adding', title);
    this.tasks = [...this.tasks, title];
    return this.tasks.length;
  }

  @Server()
  async fail() { throw new Error('the printer is on fire'); }

  render() { return html\`<h1>Tasks</h1><p>\${this.tasks.join(', ')}</p>\`; }
}
`);
  expect(await run(root, ['call', '/tasks'])).toMatchObject({ ok: false, diagnostics: [{ code: 'COSSACK_DEV_SERVER_MISSING' }] });
  expect((await run(root, ['migration', 'up'])).ok).toBe(true);
  await dev(root);

  expect(await run(root, ['call', '/tasks'])).toMatchObject({ ok: true, data: { status: 200, text: 'Tasks Write', state: { tasks: ['Write'] } } });
  expect(await run(root, ['call', '/tasks', 'add', '{"title":"Test"}'])).toMatchObject({ ok: true, data: { result: 2, state: { tasks: ['Write', 'Test'] } } });
  expect(await run(root, ['call', '/tasks', 'add', '{"title":"T"}']))
    .toMatchObject({ ok: false, diagnostics: [{ code: 'COSSACK_VALIDATION_FAILED', fieldErrors: { title: expect.any(String) } }] });
  const failed = await run(root, ['call', '/tasks', 'fail']);
  expect(failed.ok).toBe(false);
  expect(failed.data.log.join('\n')).toContain('the printer is on fire');

  const account = JSON.stringify({ name: 'Ada', email: 'ada@example.com', password: 'a-long-password', turnstile: '' });
  expect((await run(root, ['call', '/dashboard'])).data.url).toContain('/auth/login');
  expect(await run(root, ['call', '/auth/register', 'register', account, '--visitor', 'ada'])).toMatchObject({ ok: true });
  expect((await run(root, ['call', '/dashboard', '--visitor', 'ada'])).data).toMatchObject({ status: 200, url: expect.stringMatching(/\/dashboard$/) });
  expect((await run(root, ['call', '/dashboard'])).data.url).toContain('/auth/login');

  const log = await run(root, ['logs', '--limit', '500']);
  expect(log.data.running).toBe(true);
  expect(log.data.entries.join('\n')).toContain('adding Test');
  const errors = (await run(root, ['logs', '--errors'])).data.entries.join('\n');
  expect(errors).toContain('the printer is on fire');
  expect(errors).not.toContain('adding Test');

  const { readDatabaseSchema } = await import('../src/database-schema.js');
  const schema = await readDatabaseSchema(root, { table: 'sessions' });
  expect(schema.data.tables.sessions.columns).toMatchObject({ id: expect.stringContaining('primary key'), user_id: expect.stringContaining('VARCHAR') });
  expect(await readDatabaseSchema(root, { table: 'nope' })).toMatchObject({ ok: false, data: { tables: expect.arrayContaining(['users']) } });
}, 180_000);
