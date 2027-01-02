import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { expect as browserExpect } from '@playwright/test';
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
import { Accordion, AlertDialog, Breadcrumb, Drawer, DropdownMenu, HoverCard, NavigationMenu, Pagination, Popover, Sheet, Sidebar, Tabs } from '@cossackframework/ui';
import { html, component } from '@cossackframework/core';
import { render } from '@cossackframework/renderer';
const items = [{ label: 'Edit' }, { label: 'Copy', disabled: true }, { separator: true }, { label: 'Delete', destructive: true }];
const nav = [{ value: 'home', label: 'Home', href: '#home', active: true }, { value: 'team', label: 'Team', children: [{ value: 'people', label: 'People', href: '#people' }] }];
const footer = html\`<span class="group-[.is-collapsed]:hidden">Cossack</span>\`;
const tabs = [{ value: 'a', label: 'First', content: 'One' }, { value: 'b', label: 'Second', content: 'Two' }];
render(html\`
  \${component(DropdownMenu, { id: 'menu', trigger: 'Menu', items, class: 'w-9' })}
  \${component(Popover, { id: 'popover', trigger: 'Open', side: 'bottom', contentProps: { class: 'p-2' } }, 'Text')}
  \${component(HoverCard, { id: 'card', label: 'Card', content: 'Card' }, html\`<button>Hover</button>\`)}
  \${component(NavigationMenu, { id: 'navigation', label: 'Pages', trigger: 'click', sections: [{ value: 'docs', label: 'Docs', items: [{ value: 'start', label: 'Start', href: '#start' }] }] })}
  \${component(Accordion, { id: 'accordion', summary: 'More' }, 'Text')}
  \${component(Breadcrumb, { items: [{ value: 'home', label: 'Home', href: '#' }, { value: 'here', label: 'Here' }] })}
  \${component(Pagination, { page: 1, totalPages: 3, onPageChange: () => {} })}
  \${component(Tabs, { id: 'pills', label: 'Pills', items: tabs })}
  \${component(Tabs, { id: 'lines', label: 'Lines', items: tabs, variant: 'underline', orientation: 'vertical' })}
  \${component(Sidebar, { id: 'sidebar', label: 'Main', items: nav, footer })}
  \${component(Sidebar, { id: 'rail', label: 'Rail', items: nav, footer, collapsed: true })}
  \${component(AlertDialog, { id: 'alert', title: 'Delete?' })}
  \${component(Sheet, { id: 'sheet', 'aria-label': 'Sheet' }, 'Text')}
  \${component(Drawer, { id: 'drawer', title: 'Drawer', side: 'bottom' }, 'Text')}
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
  const page = await browser.newPage({ reducedMotion: 'no-preference' });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForSelector('#pills .cs-tabs__indicator[style]', { state: 'attached' });
  return page;
}

const styles = (page, selector, ...names) => page.locator(selector).first().evaluate((element, names) =>
  Object.fromEntries(names.map(name => [name, getComputedStyle(element)[name]])), names);
// Runs the change and, in the same task, returns what moves: the names of keyframes and of properties in a transition.
const moving = (page, selector, change) => page.evaluate(({ selector, change }) => {
  const element = document.querySelector(selector);
  element[change]();
  return element.getAnimations({ subtree: true }).map(animation => animation.animationName ?? animation.transitionProperty).sort();
}, { selector, change });

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-overlay-styles-'));
  browser = await launchBrowser();
});
afterAll(async () => {
  await browser?.close();
  for (const server of servers) server.close();
  await fs.rm(root, { recursive: true, force: true });
});

it('animates overlays when they open and close, and hides them when they are closed', async () => {
  const page = await open('motion', `${theme('base.css')}\n${theme('theme.css')}`, []);
  const expected = {
    '#alert': { open: ['cs-panel-in', 'opacity'], close: ['opacity'], show: 'showModal', hide: 'close' },
    '#sheet': { open: ['transform'], close: ['transform'], show: 'showModal', hide: 'close' },
    '#drawer': { open: ['transform'], close: ['transform'], show: 'showModal', hide: 'close' },
    '#menu-menu': { open: ['cs-popover-in'], close: ['opacity', 'transform'], show: 'showPopover', hide: 'hidePopover' },
    '#popover-content': { open: ['cs-popover-in'], close: ['opacity', 'transform'], show: 'showPopover', hide: 'hidePopover' },
    '#card': { open: ['opacity', 'transform'], close: ['opacity', 'transform'], show: 'showPopover', hide: 'hidePopover' },
    '#navigation-panel-docs': { open: ['opacity', 'transform'], close: ['opacity', 'transform'], show: 'showPopover', hide: 'hidePopover' },
  };
  for (const [selector, { open, close, show, hide }] of Object.entries(expected)) {
    await browserExpect(page.locator(selector)).toHaveCSS('display', 'none');
    expect(await moving(page, selector, show), selector).toEqual(expect.arrayContaining(open));
    await page.locator(selector).evaluate(element => Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)));
    await browserExpect(page.locator(selector)).toHaveCSS('opacity', '1');
    expect(await moving(page, selector, hide), selector).toEqual(expect.arrayContaining(close));
    expect(await styles(page, selector, 'display'), selector).not.toEqual({ display: 'none' });
    await browserExpect(page.locator(selector)).toHaveCSS('display', 'none');
  }

  await page.locator('#sheet').evaluate(element => element.showModal());
  await browserExpect.poll(() => page.locator('#sheet > .cs-sheet__panel').evaluate(element => innerWidth - element.getBoundingClientRect().right)).toBe(0);
  await page.close();
});

it('styles the overlays and navigation without Tailwind', async () => {
  const page = await open('plain', `${theme('base.css')}\n${theme('theme.css')}`, []);
  await page.locator('#menu').click();
  await browserExpect(page.locator('#menu-menu')).toBeVisible();
  const item = name => `#menu-menu [role=menuitem]:text-is("${name}")`;
  expect(await styles(page, item('Edit'), 'paddingLeft', 'fontSize', 'cursor')).toEqual({ paddingLeft: '12px', fontSize: '14px', cursor: 'pointer' });
  expect(await styles(page, item('Copy'), 'opacity', 'cursor')).toEqual({ opacity: '0.5', cursor: 'not-allowed' });
  expect(await styles(page, item('Delete'), 'color')).toEqual({ color: 'oklch(0.47 0.193 27.25)' });
  await page.keyboard.press('Escape');

  expect(await styles(page, '#alert .cs-alert-dialog__panel', 'maxWidth', 'borderTopWidth')).toEqual({ maxWidth: '448px', borderTopWidth: '1px' });
  expect(await styles(page, '#sheet', 'overscrollBehavior')).toEqual({ overscrollBehavior: 'contain' });
  expect(await styles(page, '#drawer .cs-drawer__panel', 'borderTopLeftRadius', 'borderBottomLeftRadius')).toEqual({ borderTopLeftRadius: '16px', borderBottomLeftRadius: '0px' });

  expect(await styles(page, '.cs-breadcrumb__current', 'fontWeight')).toEqual({ fontWeight: '500' });
  expect(await styles(page, '.cs-pagination [aria-current=page]', 'backgroundColor', 'width')).toEqual({ backgroundColor: 'oklch(0.205 0 0)', width: '36px' });
  expect(await styles(page, '#accordion .cs-accordion__chevron', 'transform')).toEqual({ transform: 'none' });
  await page.locator('#accordion-trigger').click();
  await browserExpect(page.locator('#accordion .cs-accordion__chevron')).toHaveCSS('transform', 'matrix(-1, 0, 0, -1, 0, 0)');

  expect(await styles(page, '#pills .cs-tabs__indicator', 'top', 'borderTopWidth', 'backgroundColor')).toEqual({ top: '4px', borderTopWidth: '1px', backgroundColor: 'oklch(1 0 0)' });
  expect(await styles(page, '#lines .cs-tabs__indicator', 'right', 'width', 'borderRightWidth', 'borderRightColor')).toEqual({ right: '0px', width: '2px', borderRightWidth: '2px', borderRightColor: 'oklch(0.205 0 0)' });
  await page.locator('#pills-tab-a').focus();
  await page.keyboard.press('ArrowRight');
  expect(await styles(page, '#pills-tab-b', 'outlineWidth', 'outlineOffset')).toEqual({ outlineWidth: '3px', outlineOffset: '0px' });

  expect(await styles(page, '#sidebar', 'position', 'top')).toEqual({ position: 'sticky', top: '0px' });
  expect(await page.locator('#sidebar').evaluate(element => element.offsetHeight === innerHeight)).toBe(true);
  expect(await styles(page, '#sidebar .cs-sidebar__nav', 'overflowY', 'flexGrow')).toEqual({ overflowY: 'auto', flexGrow: '1' });
  expect(await styles(page, '#sidebar [aria-current=page]', 'color', 'fontWeight', 'paddingLeft')).toEqual({ color: 'oklch(0.205 0 0)', fontWeight: '500', paddingLeft: '12px' });
  expect(await styles(page, '#sidebar .cs-sidebar__group-items .cs-sidebar__link', 'color')).toEqual({ color: 'oklch(0.5 0 0)' });
  expect(await styles(page, '#rail .cs-sidebar__link', 'paddingLeft', 'justifyContent')).toEqual({ paddingLeft: '0px', justifyContent: 'center' });
  expect(await styles(page, '#rail .cs-sidebar__link .cs-sr-only', 'width', 'position')).toEqual({ width: '1px', position: 'absolute' });
  await page.close();
});

it('lets a Tailwind class from the application win over these components', async () => {
  const page = await open('tailwind', `${standardStyle()}@source "./main.js";`, [tailwind()]);
  expect(await styles(page, '#menu', 'width')).toEqual({ width: '36px' });
  expect(await styles(page, '#popover-content', 'paddingLeft')).toEqual({ paddingLeft: '8px' });
  await browserExpect(page.locator('#sidebar .cs-sidebar__footer > span')).toBeVisible();
  await browserExpect(page.locator('#rail .cs-sidebar__footer > span')).toBeHidden();
  await page.close();
});
