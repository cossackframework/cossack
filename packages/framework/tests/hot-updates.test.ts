import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { cossackSecurityPlugin } from '../src/vite-security-plugin';
import { cossackHotUpdates, hotModuleCode, type HotModuleApi } from '../src/vite-hot-updates';

const plugin = cossackSecurityPlugin({ devWarning: false }) as any;
plugin.configResolved.call({}, { root: '/app', command: 'serve', logger: { info() {} }, resolve: { alias: [] } });
const inspect = (code: string) => (plugin.api as HotModuleApi).inspectHotModule(code, '/app/src/pages/index.ts');

const page = ({ imports = '', state = '0', render = 'one', click = 'this.count++', load = '1', mount = '', extra = '' } = {}) => `import { Client, Cossack, Page, Server, State } from '@cossackframework/core';
${imports}
import { html } from '@cossackframework/renderer';
${extra}
@Page()
export default class Home extends Cossack {
  @State() count = ${state};
  async init() { this.count = ${load}; }
  onMount() { ${mount} }
  @Client() click() { ${click}; }
  @Server() async save() { this.count = ${load}; }
  render() { return html\`<p @click=\${this.click}>${render} \${this.count}</p>\`; }
}`;
const base = inspect(page())!;

it.each([
  ['the template', { render: 'two' }],
  ['a browser method', { click: 'this.count += 2' }],
  ['an import', { imports: "import { Card } from '@cossackframework/ui';" }],
])('replaces %s in the open page', (_name, change) => {
  expect(base.classes).toEqual(['Home']);
  expect(inspect(page(change))!.signature).toBe(base.signature);
});

it.each([
  ['a field', { state: '5' }],
  ['server code', { load: '2' }],
  ['a lifecycle method', { mount: 'this.count = 1;' }],
  ['code outside the class', { extra: 'const size = 10;' }],
])('reloads the page for %s', (_name, change) => {
  expect(inspect(page(change))!.signature).not.toBe(base.signature);
});

it.each([
  ['another export', page({ extra: 'export const store = new Map();' })],
  ['a private member', page().replace('@State() count', '#secret = 1; @State() count')],
  ['no component', 'export const size = 10;'],
])('does not replace a module with %s', (_name, code) => {
  expect(inspect(code)).toBeNull();
});

it('exports the class that stays in use', () => {
  const code = hotModuleCode('var _Home;\nlet Home = _Home = class Home {};\nHome = _Home = _decorate([Page()], Home);\nexport default Home;', '/app/src/pages/index.ts', ['Home']);
  expect(code).toContain('export { Home as default };');
  expect(code).not.toContain('export default Home;');
  expect(code).toContain('Home = _Home = globalThis.__cossackHot?.("/app/src/pages/index.ts", "Home", Home) ?? Home;');
  expect(code).toContain('import.meta.hot.accept();');
});

it('reloads a page that loaded a version from before the last change', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-hot-'));
  const file = path.join(directory, 'index.ts');
  try {
    await fs.writeFile(file, page());
    const hot = cossackHotUpdates() as any;
    let loaded!: (data: unknown, client: { send(payload: unknown): void }) => void;
    hot.configResolved({ server: {}, plugins: [{ name: 'cossack-security', api: { inspectHotModule: inspect } }] });
    hot.configureServer({ environments: { client: { hot: { on: (_event: string, listener: typeof loaded) => { loaded = listener; } } } } });
    const context = { environment: { name: 'client' } };
    const report = async () => JSON.parse(/hot\.send\("cossack:module-loaded", (\{.*?\})\)/.exec((await hot.transform.call(context, 'let Home = class {};', file)).code)![1]);
    const answers = (data: unknown) => { const sent: unknown[] = []; loaded(data, { send: payload => sent.push(payload) }); return sent; };

    const first = await report();
    expect(answers(first)).toEqual([]);
    await hot.hotUpdate.handler.call(context, { file, modules: [{ type: 'js', importers: new Set() }], read: async () => page({ render: 'two' }), type: 'update' });
    expect(answers(first)).toEqual([{ type: 'full-reload' }]);
    expect(answers(await report())).toEqual([]);
    expect(answers({ file, version: 'x' })).toEqual([]);
    expect(answers(undefined)).toEqual([]);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
