import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { repository, sharedApps, typecheck } from './fixtures/generated-app.js';

const project = sharedApps();

const PAGE = `import { Client, Cossack, Page, Server, State } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { html } from '@cossackframework/renderer';

@Page()
export default class Tasks extends Cossack {
  @State() tasks: string[] = [];
  @State({ locked: true }) owner = 'Ada';
  @State() since = new Date('2026-01-02T03:04:05Z');

  async init() { this.tasks = ['Write']; }

  @Server({ input: input.string({ minLength: 2 }) })
  async add(title: string) { this.tasks.push(title); return this.tasks.length; }

  @Server() async finish() { this.redirect('/tasks?done=1'); }
  @Server() async *count() { yield 1; yield 2; }
  @Server() async remember() { const { setCookie } = await import('hono/cookie'); setCookie(this.c, 'seen', 'yes'); }
  @Client() clear() { this.tasks = []; }

  render() { return html\`<h1>Tasks of \${this.owner}</h1><ul>\${this.tasks.map(task => html\`<li>\${task} &amp; more</li>\`)}</ul>\`; }
}
`;

const TEST = `import { expect, it } from 'vitest';
import { testApp } from 'cossack/testing';

it('opens a page and calls its methods', async () => {
  const app = await testApp();
  const page = await app.open('/tasks');
  expect(page.status).toBe(200);
  expect(page.text).toContain('Tasks of Ada Write & more');
  expect(page.state).toEqual({ tasks: ['Write'], owner: 'Ada', since: new Date('2026-01-02T03:04:05Z') });
  expect(await page.call('add', 'Test')).toBe(2);
  expect(page.state.tasks).toEqual(['Write', 'Test']);
  await expect(page.call('add', 'x')).rejects.toMatchObject({ code: 'COSSACK_VALIDATION_FAILED' });
  await expect(page.call('clear')).rejects.toMatchObject({ status: 403 });
  expect(await page.call('count')).toEqual([1, 2]);
  await page.call('finish');
  expect(page.redirect).toBe('/tasks?done=1');
  await page.call('remember');
  expect(app.cookies.get('seen')).toBe('yes');
  expect((await app.open('/nothing-here')).status).toBe(404);
  await app.settled();
});
`;

const SIGN_UP = `import { expect, it } from 'vitest';
import { testApp } from 'cossack/testing';

it('creates an account in an empty database and opens the dashboard with its session', async () => {
  const app = await testApp();
  expect((await app.open('/dashboard')).url).toContain('/auth/');
  const page = await app.open('/auth/register');
  await page.call('register', { name: 'Ada', email: 'ada@example.com', password: 'a-long-password' });
  expect((await app.open('/dashboard')).text).toContain('Ada');
});
`;

async function runTests(root) {
  const { NODE_ENV: _mode, VITEST: _vitest, ...env } = process.env;
  try {
    return (await promisify(execFile)(process.execPath, [path.join(repository, 'node_modules/vitest/vitest.mjs'), 'run', '--reporter=verbose'], { cwd: root, env, timeout: 90_000, maxBuffer: 4 * 1024 * 1024 })).stdout;
  } catch (error) { throw new Error(`${error.stdout}\n${error.stderr}`); }
}

it.each([['node', []], ['cloudflare', []], ['node', ['dashboard']], ['cloudflare', ['dashboard']]])('runs the tests of a %s application with %j', async (adapter, features) => {
  const root = await project(adapter, features, features.length ? { database: adapter === 'node' ? 'sqlite' : 'd1' } : {});
  await fs.mkdir(path.join(root, 'src/pages/tasks'), { recursive: true });
  await fs.writeFile(path.join(root, 'src/pages/tasks/index.ts'), PAGE);
  await fs.writeFile(path.join(root, 'src/tests/tasks.test.ts'), TEST);
  if (features.length) await fs.writeFile(path.join(root, 'src/tests/sign-up.test.ts'), SIGN_UP);
  const output = await runTests(root);
  expect(output).toContain('opens a page and calls its methods');
  if (features.length) expect(output).toContain('creates an account in an empty database');
  await typecheck(root, `${adapter} tests`);
}, 180_000);
