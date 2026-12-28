import { expect, it } from 'vitest';
import { cossackSecurityPlugin } from '../src/vite-security-plugin';
import { hotModuleCode, type HotModuleApi } from '../src/vite-hot-updates';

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
