import { launchBrowser, standardStyle, tailwind, repository, toolRequire } from './helpers.js';
import { it, expect } from 'vitest';
import { expect as browserExpect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { html, renderToString, minifyHtml } from '../../../renderer/dist/server.js';
import { component } from '../../../renderer/dist/index.js';
import { DashboardShell } from '../../dist/blocks/index.js';

const { build } = await import(toolRequire.resolve('vite'));

it('opens the sidebar over the page on a phone, and beside it on a wide screen', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-dashboard-shell-'));
  let server, browser;
  const templateSource = `(props = {}) => component(DashboardShell, { brand: { name: 'Acme' }, account: { name: 'Ada', email: 'ada@example.com' },
    navigation: [{ value: 'home', label: 'Home', href: '#home', active: true }, { value: 'group', label: 'Reports', children: [{ value: 'sales', label: 'Sales', href: '#sales' }] }],
    collapsed: false, onCollapsedChange: () => {}, onLogout: () => {}, onThemeToggle: () => {}, ...props }, html\`<h1>Page</h1><div style="height:2000px"></div>\`)`;
  const template = new Function('html', 'component', 'DashboardShell', `return (${templateSource})`)(html, component, DashboardShell);
  try {
    const scope = path.join(root, 'node_modules/@cossackframework');
    await fs.mkdir(scope, { recursive: true });
    for (const name of ['renderer', 'core', 'ui']) await fs.symlink(path.join(repository, 'packages', name), path.join(scope, name), 'dir');
    await fs.writeFile(path.join(root, 'index.html'), `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body><main id="app">${minifyHtml(renderToString(template(), { hydrate: true }))}</main><script type="module" src="/main.js"></script></body></html>`);
    await fs.writeFile(path.join(root, 'style.css'), standardStyle());
    await fs.writeFile(path.join(root, 'main.js'), `
import './style.css';
import { html, component } from '@cossackframework/core';
import { hydrate, render } from '@cossackframework/renderer';
import { DashboardShell } from '@cossackframework/ui/blocks';
const template = ${templateSource}, container = document.querySelector('#app');
let props = { onCollapsedChange: collapsed => { window.collapsed = collapsed; window.update({ collapsed }); } };
window.update = next => { props = { ...props, ...next }; render(template(props), container); };
hydrate(template(props), container);
window.ready = true;
`);
    await build({ root, configFile: false, logLevel: 'silent', plugins: [await tailwind()], build: { outDir: 'dist', emptyOutDir: true } });
    server = createServer(async (request, response) => {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      const file = path.join(root, 'dist', pathname === '/' ? 'index.html' : path.basename(path.dirname(pathname)), pathname === '/' ? '' : path.basename(pathname));
      try { const body = await fs.readFile(file.replace(/\/$/, '')); response.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'); response.end(body); }
      catch { response.writeHead(404); response.end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    browser = await launchBrowser();
    const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

    const withoutScripts = await (await browser.newContext({ ...phone, javaScriptEnabled: false })).newPage();
    await withoutScripts.goto(url);
    await browserExpect(withoutScripts.getByRole('link', { name: 'Home' })).toBeHidden();
    await withoutScripts.getByRole('button', { name: 'Expand navigation' }).click();
    await browserExpect(withoutScripts.getByRole('link', { name: 'Home' })).toBeVisible();

    const page = await (await browser.newContext(phone)).newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.waitForFunction(() => window.ready);
    const open = page.getByRole('button', { name: 'Expand navigation' }), home = page.getByRole('link', { name: 'Home' });
    expect(await page.evaluate(() => [document.querySelector('h1').getBoundingClientRect().left, document.documentElement.scrollWidth])).toEqual([16, 390]);
    await browserExpect(home).toBeHidden();
    await open.click();
    await browserExpect(home).toBeVisible();
    expect(await page.locator('#dashboard-navigation').evaluate(element => { const box = element.getBoundingClientRect(); return [box.left, box.top, box.width, box.height]; })).toEqual([0, 0, 248, 844]);
    await page.getByText('Reports').click();
    await browserExpect(page.getByRole('link', { name: 'Sales' })).toBeVisible();
    await page.locator('#dashboard-account-menu').click();
    const logout = page.getByRole('menuitem', { name: 'Log out' });
    await browserExpect(logout).toBeVisible();
    const box = await logout.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await page.keyboard.press('Escape');
    await browserExpect(logout).toBeHidden();
    await browserExpect(home).toBeVisible();
    await page.getByRole('link', { name: 'Sales' }).click();
    await browserExpect(home).toBeHidden();
    expect(new URL(page.url()).hash).toBe('#sales');

    await open.click();
    await page.keyboard.press('Escape');
    await browserExpect(home).toBeHidden();
    await browserExpect(open).toBeFocused();
    await open.click();
    await page.touchscreen.tap(370, 400);
    await browserExpect(home).toBeHidden();
    await open.click();
    await page.getByRole('button', { name: 'Collapse navigation' }).click();
    await browserExpect(home).toBeHidden();
    expect(await page.evaluate(() => window.collapsed)).toBeUndefined();

    // The stored choice for wide screens does not make the menu narrow on a phone.
    await page.evaluate(() => window.update({ collapsed: true }));
    await open.click();
    await browserExpect(page.getByText('Reports')).toBeInViewport();
    await browserExpect(page.locator('#dashboard-navigation')).toHaveCSS('width', '248px');

    await page.setViewportSize({ width: 1280, height: 800 });
    await browserExpect(page.locator('[data-dashboard-header]')).toBeHidden();
    await browserExpect(page.locator('#dashboard-navigation')).toHaveCSS('width', '72px');
    expect(await page.locator('#dashboard-menu').evaluate(element => element.matches(':popover-open'))).toBe(false);
    await page.getByRole('button', { name: 'Expand navigation' }).click();
    await browserExpect(page.locator('#dashboard-navigation')).toHaveCSS('width', '248px');
    expect(await page.evaluate(() => window.collapsed)).toBe(false);
    await browserExpect(home).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve());
    await fs.rm(root, { recursive: true, force: true });
  }
}, 120000);
