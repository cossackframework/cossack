import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { launchBrowser, repository, standardStyle, toolRequire } from './helpers.js';

const { build } = await import(toolRequire.resolve('vite'));
const { default: tailwind } = await import(toolRequire.resolve('@tailwindcss/vite'));
const theme = file => `@import ${JSON.stringify(path.join(repository, 'packages/ui/src/theme', file))};`;

let root, browser;
const servers = [];

async function open(name, style, plugins) {
  const app = path.join(root, name);
  await fs.mkdir(app);
  await fs.writeFile(path.join(app, 'index.html'), '<html><body><main id="app"></main><script type="module" src="/main.js"></script></body></html>');
  await fs.writeFile(path.join(app, 'style.css'), style);
  await fs.writeFile(path.join(app, 'main.js'), `
import './style.css';
import { Button, Input, Modal } from '@cossackframework/ui';
import { html, component } from '@cossackframework/core';
import { render } from '@cossackframework/renderer';
render(html\`
  \${component(Button, { id: 'plain' }, 'Save')}
  \${component(Button, { id: 'small', size: 'sm' }, 'Save')}
  \${component(Button, { id: 'danger', variant: 'destructive' }, 'Delete')}
  \${component(Button, { id: 'outline', variant: 'outline' }, 'Save')}
  \${component(Button, { id: 'block', block: true }, 'Save')}
  \${component(Button, { id: 'changed', class: 'h-8 rounded-full px-2 font-bold shadow-none' }, 'Save')}
  \${component(Input, { id: 'field', 'aria-label': 'Page', class: 'w-40' })}
  \${component(Input, { id: 'wrong', 'aria-label': 'Wrong', variant: 'error' })}
  \${component(Modal, { id: 'modal', 'aria-label': 'Note' }, 'Text')}
  \${component(Modal, { id: 'wide', 'aria-label': 'Wide note', size: 'max-w-2xl' }, 'Text')}
\`, document.querySelector('#app'));`);
  await build({
    root: app, configFile: false, logLevel: 'silent', plugins,
    resolve: { alias: {
      '@cossackframework/ui': path.join(repository, 'packages/ui/dist/index.js'),
      '@cossackframework/renderer': path.join(repository, 'packages/renderer/dist/index.js'),
      '@cossackframework/core': path.join(repository, 'packages/core/dist/index.js'),
    } },
    build: { outDir: 'dist' },
  });
  const server = createServer(async (request, response) => {
    const file = request.url === '/' ? '/index.html' : request.url;
    try {
      const body = await fs.readFile(path.join(app, 'dist', file));
      response.setHeader('content-type', file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'text/html');
      response.end(body);
    } catch { response.writeHead(404).end(); }
  });
  servers.push(server);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForSelector('#field');
  return page;
}

const styles = (page, selector, ...names) => page.locator(selector).evaluate((element, names) =>
  Object.fromEntries(names.map(name => [name, getComputedStyle(element)[name]])), names);
const backdrop = (page, selector) => page.locator(selector).evaluate(element => {
  const style = getComputedStyle(element, '::backdrop');
  return { overflow: style.overflow, overscroll: style.overscrollBehavior };
});

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-component-styles-'));
  browser = await launchBrowser();
});
afterAll(async () => {
  await browser?.close();
  for (const server of servers) server.close();
  await fs.rm(root, { recursive: true, force: true });
});

it('lets a Tailwind class from the application win over the component', async () => {
  const page = await open('tailwind', `${standardStyle()}@source "./main.js";`, [tailwind()]);
  expect(await styles(page, '#changed', 'height', 'paddingLeft', 'fontWeight')).toEqual({ height: '32px', paddingLeft: '8px', fontWeight: '700' });
  expect(parseFloat((await styles(page, '#changed', 'borderTopLeftRadius')).borderTopLeftRadius)).toBeGreaterThan(1000);
  expect(await styles(page, '#field', 'width')).toEqual({ width: '160px' });
  expect(await styles(page, '#modal > [data-dialog-panel]', 'maxWidth')).toEqual({ maxWidth: '512px' });
  expect(await styles(page, '#wide > [data-dialog-panel]', 'maxWidth')).toEqual({ maxWidth: '672px' });

  await page.locator('#block').focus();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement.id)).toBe('changed');
  expect(await styles(page, '#changed', 'outlineStyle', 'outlineWidth')).toEqual({ outlineStyle: 'solid', outlineWidth: '3px' });
});

it('styles the components without Tailwind', async () => {
  const page = await open('plain', `${theme('base.css')}\n${theme('theme.css')}`, []);
  expect(await styles(page, '#plain', 'height', 'paddingLeft', 'borderTopWidth', 'color')).toEqual({ height: '36px', paddingLeft: '16px', borderTopWidth: '0px', color: 'oklch(0.985 0 0)' });
  expect(await styles(page, '#small', 'height', 'columnGap')).toEqual({ height: '32px', columnGap: '6px' });
  expect(await styles(page, '#danger', 'color')).toEqual({ color: 'oklch(0.47 0.193 27.25)' });
  expect(await styles(page, '#field', 'height', 'borderTopWidth')).toEqual({ height: '36px', borderTopWidth: '1px' });
  expect(await styles(page, '#outline', 'backgroundColor', 'borderTopWidth')).toEqual({ backgroundColor: 'rgba(0, 0, 0, 0)', borderTopWidth: '1px' });
  expect(await styles(page, '#wrong', 'borderTopColor')).toEqual({ borderTopColor: 'oklch(0.47 0.193 27.25)' });
  expect(await page.locator('#block').evaluate(element => element.offsetWidth === element.parentElement.clientWidth)).toBe(true);
  expect(await styles(page, '#modal', 'overscrollBehavior')).toEqual({ overscrollBehavior: 'contain' });
  expect(await backdrop(page, '#modal')).toEqual({ overflow: 'hidden', overscroll: 'contain' });

  const resting = await styles(page, '#plain', 'backgroundColor');
  await page.locator('#plain').hover();
  await page.waitForFunction(color => getComputedStyle(document.querySelector('#plain')).backgroundColor !== color, resting.backgroundColor);

  await page.locator('#block').focus();
  await page.keyboard.press('Tab');
  expect(await styles(page, '#changed', 'outlineWidth', 'outlineOffset')).toEqual({ outlineWidth: '3px', outlineOffset: '0px' });
});
