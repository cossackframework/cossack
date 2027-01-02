import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { launchBrowser, repository, standardStyle, tailwind, toolRequire } from './helpers.js';

const { build } = await import(toolRequire.resolve('vite'));
const theme = file => `@import ${JSON.stringify(path.join(repository, 'packages/ui/src/theme', file))};`;
const destructive = 'oklch(0.47 0.193 27.25)', primary = 'oklch(0.205 0 0)', clear = 'rgba(0, 0, 0, 0)';

let root, browser;
const servers = [];

async function open(name, style, plugins) {
  const app = path.join(root, name);
  await fs.mkdir(app);
  await fs.writeFile(path.join(app, 'index.html'), '<html><body><main id="app"></main><script type="module" src="/main.js"></script></body></html>');
  await fs.writeFile(path.join(app, 'style.css'), style);
  await fs.writeFile(path.join(app, 'main.js'), `
import './style.css';
import * as UI from '@cossackframework/ui';
import { html, component as c } from '@cossackframework/core';
import { render } from '@cossackframework/renderer';
const options = html\`<option value="a">A</option>\`, name = { 'aria-label': 'Name' };
const items = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
render(html\`
  \${c(UI.Textarea, { id: 'text', class: 'w-40', ...name })}
  \${c(UI.Textarea, { id: 'text-wrong', variant: 'error', ...name })}
  \${c(UI.NativeSelect, { id: 'select', ...name }, options)}
  \${c(UI.NativeSelect, { id: 'select-small', size: 'sm', inline: true, ...name }, options)}
  \${c(UI.Switch, { id: 'on', checked: true, ...name })}
  \${c(UI.Toggle, { id: 'pressed', pressed: true }, 'B')}
  \${c(UI.Toggle, { id: 'released' }, 'B')}
  \${c(UI.ToggleGroup, { id: 'group', label: 'Group', type: 'multiple', value: ['a'], items })}
  \${c(UI.Field, { for: 'x', label: 'X', error: 'Required', control: () => '' })}
  \${c(UI.Label, { id: 'muted', muted: true }, 'Muted')}
  \${c(UI.Calendar, { id: 'calendar', value: '2026-03-10', today: '2026-03-12' })}
  \${c(UI.ColorPicker, { id: 'color', value: '#ff8800', label: 'Color' })}
  \${c(UI.ColorPicker, { id: 'color-wide', value: '#ff8800', label: 'Color', class: 'w-20' })}
  \${c(UI.ButtonGroup, { label: 'Actions' }, html\`\${c(UI.Button, { type: 'button' }, 'One')}<a id="joined" href="#one" class="rounded-md">Two</a>\`)}
  \${c(UI.CodeEditor, { id: 'code', value: 'a' })}
  \${c(UI.CodeEditor, { id: 'code-plain', value: 'a', class: 'mine' })}
\`, document.querySelector('#app'));`);
  await build({
    root: app, configFile: false, logLevel: 'silent', plugins,
    resolve: { alias: Object.fromEntries(['ui', 'renderer', 'core'].map(name => [`@cossackframework/${name}`, path.join(repository, `packages/${name}/dist/index.js`)])) },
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
  await page.waitForSelector('#calendar');
  return page;
}

const style = (page, selector, name) => page.locator(selector).first().evaluate((element, name) => getComputedStyle(element)[name], name);

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-form-styles-'));
  browser = await launchBrowser();
});
afterAll(async () => {
  await browser?.close();
  for (const server of servers) server.close();
  await fs.rm(root, { recursive: true, force: true });
});

it('styles the form controls without Tailwind', async () => {
  const page = await open('plain', `${theme('base.css')}\n${theme('theme.css')}`, []);
  expect(await style(page, '#text-wrong', 'borderTopColor')).toBe(destructive);
  expect(await style(page, '#select', 'backgroundColor')).toBe(clear);
  expect(await style(page, '#select', 'colorScheme')).toBe('light dark');
  expect(await style(page, '#select > option', 'backgroundColor')).toBe('oklch(1 0 0)');
  expect(await style(page, '#select-small', 'height')).toBe('32px');
  expect(await page.locator('#select-small').evaluate(element => element.offsetWidth < 200)).toBe(true);
  expect(await style(page, '.cs-switch__track', 'backgroundColor')).toBe(primary);
  expect(await style(page, '.cs-switch__thumb', 'translate')).toBe('20px');
  expect(await style(page, '#on', 'width')).toBe('1px');
  expect(await style(page, '#pressed', 'backgroundColor')).toBe(primary);
  expect(await style(page, '#released', 'backgroundColor')).toBe(clear);
  expect(await style(page, '#group > [aria-pressed="true"]', 'boxShadow')).not.toBe('none');
  expect(await style(page, '#group > [aria-pressed="false"]', 'boxShadow')).toBe('none');
  expect(await style(page, '.cs-field__error', 'color')).toBe(destructive);
  expect(await style(page, '#muted', 'color')).toBe('oklch(0.5 0 0)');
  expect(await style(page, '[data-date="2026-03-10"]', 'backgroundColor')).toBe(primary);
  expect(await style(page, '[data-date="2026-03-12"]', 'backgroundColor')).toBe('oklch(0.97 0 0)');
  expect(await style(page, '.cs-color-picker', 'width')).toBe('32px');
  expect(await style(page, '.cs-code-editor:has(#code)', 'borderTopWidth')).toBe('1px');
  expect(await style(page, '.cs-code-editor:has(#code-plain)', 'borderTopWidth')).toBe('0px');

  await page.locator('html').evaluate(element => element.classList.add('dark'));
  expect(await style(page, '#select', 'colorScheme')).toBe('dark');

  await page.locator('#text').focus();
  await page.keyboard.press('Tab');
  expect(await style(page, '#text-wrong', 'outlineWidth')).toBe('3px');
  expect(await style(page, '#text-wrong', 'outlineColor')).toContain('/ 0.2)');
});

it('lets a Tailwind class from the application win over a form control', async () => {
  const page = await open('tailwind', `${standardStyle()}@source "./main.js";`, [tailwind()]);
  expect(await style(page, '#text', 'width')).toBe('160px');
  expect(await style(page, '.cs-color-picker:has(#color-wide)', 'width')).toBe('80px');
  expect(await style(page, '.cs-color-picker:has(#color-wide)', 'height')).toBe('32px');
  expect(await style(page, '#joined', 'borderTopLeftRadius')).toBe('0px');
  expect(await style(page, '#joined', 'borderTopRightRadius')).toBe('8px');
});
