import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { cleanupRoots, project } from './fixtures/generated-app.js';

afterEach(cleanupRoots);

const page = ({ title = 'one', step = 1, start = 0, attribute = '@click' } = {}) => `import { Client, Cossack, Page, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
@Page()
export default class Hot extends Cossack {
  @State() count = ${start};
  @Client() add() { this.count += ${step}; }
  render() { return html\`<h1>${title}</h1><button ${attribute}=\${this.add}>\${this.count}</button>\`; }
}
`;

it.each(['node', 'cloudflare'])('keeps the state of an open page when its template changes: %s', async adapter => {
  const root = await project(adapter, []);
  const file = path.join(root, 'src/pages/hot/index.ts');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, page());
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { createServer } from 'vite';
    const server = await createServer({ server: { port: 0, host: '127.0.0.1' } });
    await server.listen();
    console.log('DEV_PORT=' + server.httpServer.address().port);
    process.on('message', async () => { await server.close(); process.exit(0); });
  `], { cwd: root, env: { ...process.env, NODE_ENV: 'development', VITEST: '' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data; });
  let browser;
  try {
    await expect.poll(() => { if (child.exitCode !== null) throw new Error(output); return /DEV_PORT=(\d+)/.exec(output)?.[1]; }, { timeout: 60_000 }).toBeTruthy();
    browser = await chromium.launch();
    const tab = await browser.newPage();
    let connected = false, active = 0;
    tab.on('framenavigated', () => { connected = false; });
    tab.on('response', () => { active = Date.now(); });
    tab.on('console', message => { if (message.text() === '[vite] connected.') connected = true; });
    await tab.goto(`http://127.0.0.1:${/DEV_PORT=(\d+)/.exec(output)[1]}/hot`);
    const count = () => tab.textContent('button');
    const title = () => tab.textContent('h1').catch(() => null);
    await expect.poll(async () => { await tab.click('button'); return Number(await count()); }, { timeout: 60_000 }).toBeGreaterThan(0);
    const before = Number(await count());
    await tab.evaluate(() => { window.sameDocument = true; });
    const reloaded = () => tab.evaluate(() => window.sameDocument !== true);
    // A page that has just loaded misses a change until it is connected to Vite again.
    const settled = () => connected && Date.now() - active > 300;
    const save = async options => { await expect.poll(settled, { timeout: 15_000 }).toBe(true); await fs.writeFile(file, page(options)); };

    await save({ title: 'two', step: 10 });
    await expect.poll(title, { timeout: 15_000 }).toBe('two');
    expect(await count()).toBe(String(before));
    await tab.click('button');
    await expect.poll(count).toBe(String(before + 10));
    expect(await reloaded()).toBe(false);

    await save({ title: 'three', step: 10, start: 500 });
    await expect.poll(title, { timeout: 15_000 }).toBe('three');
    expect(await count()).toBe('500');
    expect(await reloaded()).toBe(true);

    const overlay = () => tab.evaluate(() => document.querySelector('vite-error-overlay')?.shadowRoot.textContent ?? '');
    await save({ title: 'four', start: 500, attribute: 'onClick' });
    await expect.poll(overlay, { timeout: 30_000 }).toContain('COSSACK_TEMPLATE_EVENT_ATTRIBUTE');
    await save({ title: 'five', start: 500 });
    await expect.poll(title, { timeout: 15_000 }).toBe('five');
    await expect.poll(overlay, { timeout: 15_000 }).toBe('');

    await save({ title: '${this.missing.name}', start: 500 });
    await expect.poll(() => tab.innerText('body').catch(() => ''), { timeout: 15_000 }).toContain("reading 'name'");
    await save({ title: 'six', start: 500 });
    await expect.poll(title, { timeout: 15_000 }).toBe('six');

    // The page receives the old module only after the change.
    await expect.poll(settled, { timeout: 15_000 }).toBe(true);
    let release, asked;
    const changed = new Promise(resolve => { release = resolve; });
    const requested = new Promise(resolve => { asked = resolve; });
    await tab.route(url => url.pathname === '/src/pages/hot/index.ts', async route => {
      const response = await route.fetch();
      asked();
      await changed;
      await route.fulfill({ response });
    }, { times: 1 });
    await tab.reload({ waitUntil: 'commit' });
    await requested;
    const updates = () => output.split('hmr update').length, sent = updates();
    await fs.writeFile(file, page({ title: 'seven', start: 500 }));
    await expect.poll(updates, { timeout: 15_000 }).toBeGreaterThan(sent);
    release();
    await expect.poll(title, { timeout: 15_000 }).toBe('seven');
  } finally {
    await browser?.close();
    if (child.connected) child.send('STOP'); else child.kill('SIGTERM');
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
  }
}, 180_000);
