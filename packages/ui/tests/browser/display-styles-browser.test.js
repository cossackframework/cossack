import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { launchBrowser, repository, toolRequire } from './helpers.js';

const { build } = await import(toolRequire.resolve('vite'));
const theme = file => `@import ${JSON.stringify(path.join(repository, 'packages/ui/src/theme', file))};`;

let root, browser, server, url;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-display-styles-'));
  await fs.writeFile(path.join(root, 'index.html'), '<html><body><main id="app"></main><script type="module" src="/main.js"></script></body></html>');
  await fs.writeFile(path.join(root, 'style.css'), `${theme('base.css')}\n${theme('theme.css')}\n.tight { padding: 4px; } .right { text-align: right; } .red { color: rgb(255, 0, 0); }`);
  await fs.writeFile(path.join(root, 'main.js'), `
import './style.css';
import * as UI from '@cossackframework/ui';
import { DashboardShell, DashboardStat, linkButton, listTable, notice, rowActions } from '@cossackframework/ui/blocks';
import { html, component as c } from '@cossackframework/core';
import { render } from '@cossackframework/renderer';
const shell = { brand: { name: 'Acme' }, account: { name: 'Ada', email: 'ada@example.com' }, navigation: [], onCollapsedChange() {}, onLogout() {}, onThemeToggle() {} };
window.show = (collapsed, page) => render(html\`\${c(DashboardShell, { ...shell, collapsed }, page ?? html\`<p>Page</p>\`)}\`, document.querySelector('#app'));
window.showParts = () => render(html\`
  \${c(UI.Spinner, { id: 'spinner' })}\${c(UI.Spinner, { id: 'red-spinner', color: 'red' })}\${c(UI.Skeleton, { id: 'skeleton' })}
  \${c(UI.Card, { id: 'card', hoverable: true, padding: 'default' }, 'Card')}
  \${c(UI.Card, {}, html\`\${c(UI.CardHeader, {}, 'Head')}\${c(UI.CardBody, { id: 'body' }, 'Body')}\`)}
  \${c(UI.Card, {}, c(UI.CardBody, { id: 'tight', class: 'tight' }, 'Body'))}
  \${c(UI.Item, { id: 'item', hoverable: true }, 'Item')}
  \${c(UI.Alert, { id: 'alert', variant: 'warning', accent: true }, 'Text')}
  \${notice('Broken', 'error')}
  \${c(UI.Table, { id: 'table', striped: true }, html\`<tbody><tr><td>1</td></tr><tr id="even"><td>2</td></tr>\${c(UI.TableRow, { id: 'row' }, html\`\${c(UI.TableHead, { id: 'head', class: 'right' }, '3')}\`)}</tbody>\`)}
  \${c(UI.Typography, { id: 'list', variant: 'ol', type: 'I' }, html\`<li>One</li>\`)}
  \${linkButton('New', '#', 'outline')}
  \${c(DashboardStat, { id: 'stats', columns: 3, stats: [{ id: 'a', label: 'A', value: 1 }] })}
  \${listTable({ rows: [{ id: 'a' }], key: row => row.id, columns: [{ label: 'Name', cell: () => rowActions([{ id: 'edit', label: 'Edit', href: '#' }]) }] })}
\`, document.querySelector('#app'));
window.ready = true;`);
  await build({
    root, configFile: false, logLevel: 'silent',
    resolve: { alias: {
      '@cossackframework/ui/blocks': path.join(repository, 'packages/ui/dist/blocks/index.js'),
      '@cossackframework/ui': path.join(repository, 'packages/ui/dist/index.js'),
      '@cossackframework/renderer': path.join(repository, 'packages/renderer/dist/index.js'),
      '@cossackframework/core': path.join(repository, 'packages/core/dist/index.js'),
    } },
    build: { outDir: 'dist' },
  });
  server = createServer(async (request, response) => {
    const file = request.url === '/' ? '/index.html' : request.url;
    try {
      const body = await fs.readFile(path.join(root, 'dist', file));
      response.setHeader('content-type', file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'text/html');
      response.end(body);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}/`;
  browser = await launchBrowser();
});
afterAll(async () => {
  await browser?.close();
  server?.close();
  await fs.rm(root, { recursive: true, force: true });
});

async function open(options) {
  const page = await browser.newPage(options);
  await page.goto(url);
  await page.waitForFunction(() => window.ready);
  return page;
}
const style = (page, selector, name) => page.locator(selector).first().evaluate((element, name) => getComputedStyle(element)[name], name);
const changes = async (page, selector, name, action) => {
  const before = await style(page, selector, name);
  await action();
  await page.waitForFunction(([selector, name, before]) => getComputedStyle(document.querySelector(selector))[name] !== before, [selector, name, before]);
};

it('styles the display components without Tailwind', async () => {
  const page = await open({ viewport: { width: 1000, height: 800 }, reducedMotion: 'no-preference' });
  await page.evaluate(() => window.showParts());
  expect(await style(page, '#spinner', 'animationName')).toBe('cs-spin');
  expect(await style(page, '#spinner', 'color')).toBe('oklch(0.205 0 0)');
  expect(await style(page, '#red-spinner', 'color')).toBe('rgb(255, 0, 0)');
  expect(await style(page, '#skeleton', 'animationName')).toBe('cs-pulse');
  expect(await style(page, '#card', 'paddingTop')).toBe('24px');
  expect(await style(page, '#body', 'paddingTop')).toBe('0px');
  expect(await style(page, '#tight', 'paddingTop')).toBe('4px');
  expect(await style(page, '#head', 'textAlign')).toBe('right');
  expect(await style(page, '#alert', 'borderLeftWidth')).toBe('4px');
  expect(await style(page, '[data-notice] .cs-alert__description', 'color')).toBe('oklch(0.47 0.193 27.25)');
  expect(await style(page, '#even', 'backgroundColor')).not.toBe('rgba(0, 0, 0, 0)');
  expect(await style(page, '#list', 'listStyleType')).toBe('upper-roman');
  expect((await style(page, '#stats', 'gridTemplateColumns')).split(' ')).toHaveLength(3);
  await changes(page, '#card', 'translate', () => page.locator('#card').hover());
  await changes(page, '#item', 'backgroundColor', () => page.locator('#item').hover());
  await changes(page, '#row', 'backgroundColor', () => page.locator('#row').hover());
  await changes(page, '.cs-list-page__actions', 'opacity', () => page.locator('.cs-list-page__row').hover());
});

it('does not move a card for a reader who asked for less motion', async () => {
  const page = await open({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.showParts());
  await changes(page, '#card', 'boxShadow', () => page.locator('#card').hover());
  expect(await style(page, '#card', 'translate')).toBe('none');
});

it('shows the parts of the dashboard frame that fit its state', async () => {
  const page = await open({ viewport: { width: 1000, height: 800 } });
  const theme = page.locator('.cs-dashboard-shell__theme');
  await page.evaluate(() => window.show(false));
  expect(await theme.innerText()).toBe('Light mode');
  expect(await style(page, '.cs-dashboard-shell__taskbar', 'display')).toBe('flex');
  expect(await style(page, '.cs-dashboard-shell__header', 'display')).toBe('none');
  expect(await page.getByRole('button', { name: 'Screen options' }).count()).toBe(0);
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  expect(await theme.innerText()).toBe('Dark mode');

  await page.evaluate(() => window.show(true));
  expect(await theme.innerText()).toBe('');
  expect(await page.locator('.cs-dashboard-shell__account-text').isVisible()).toBe(false);

  await page.evaluate(() => {
    const page = document.createElement('div');
    page.innerHTML = '<div data-subnav></div><div id="screen-options"></div>';
    document.querySelector('.cs-dashboard-shell__main').append(page);
  });
  expect(await style(page, '.cs-dashboard-shell__main', 'paddingTop')).toBe('0px');
  expect(await page.getByRole('button', { name: 'Screen options' }).count()).toBe(1);

  await page.setViewportSize({ width: 500, height: 800 });
  expect(await style(page, '.cs-dashboard-shell__taskbar', 'display')).toBe('none');
  expect(await page.locator('#dashboard-navigation').isVisible()).toBe(false);
  await page.locator('[popovertarget="dashboard-menu"]').click();
  expect(await page.locator('#dashboard-navigation').isVisible()).toBe(true);
});
