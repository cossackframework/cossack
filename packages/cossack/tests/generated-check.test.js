import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { cossack, sharedApps } from './fixtures/generated-app.js';

const project = sharedApps();

const check = async (root, args = []) => {
  const { stdout } = await cossack(root, ['check', ...args, '--json'], { timeout: 90_000 }).catch(error => error);
  return JSON.parse(stdout);
};

it('checks everything in one list', async () => {
  const root = await project('cloudflare', ['dashboard'], { database: 'd1' });
  const clean = await check(root);
  expect(clean.diagnostics).toEqual([expect.objectContaining({ check: 'cloudflare', severity: 'warning', code: 'COSSACK_APP_URL_INVALID' })]);
  expect(clean).toMatchObject({ command: 'check', ok: true, data: { scope: 'all', errors: 0, checks: {
    types: 'passed', templates: 'passed', 'browser-code': 'passed', routes: 'passed', providers: 'passed', cloudflare: 'passed' } } });

  await fs.mkdir(path.join(root, 'src/pages/broken'), { recursive: true });
  await fs.writeFile(path.join(root, 'src/pages/broken/index.ts'), `import { Client, Cossack, Page, Server, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class Broken extends Cossack {
  @State() count: number = 'one';

  save() { this.count++; }
  @Client() add() { this.count++; }
  @Server() async remove(id: string) {}

  render() {
    return html\`<button @clik=\${() => this.add()}>Add</button><button @click=\${() => this.save()}>Save</button>\`;
  }
}
`);
  await cossack(root, ['generate', 'component', 'Widget']);
  await fs.mkdir(path.join(root, 'src/pages/wrong-prop'), { recursive: true });
  await fs.writeFile(path.join(root, 'src/pages/wrong-prop/index.ts'), `import { Cossack, Page } from '@cossackframework/core';
import { component, html } from '@cossackframework/renderer';
import { Widget } from '../../components/Widget';

@Page()
export default class WrongProp extends Cossack {
  render() {
    return html\`\${component(Widget, { id: 'a' })}\${component(Widget, { titel: 'a' })}\`;
  }
}
`);
  const broken = await check(root);
  expect(broken.ok).toBe(false);
  const found = broken.diagnostics.map(({ check: name, code, source, severity }) => `${name} ${severity} ${code} ${source}`);
  expect(found).toEqual(expect.arrayContaining([
    expect.stringMatching(/^types error TS2322 src\/pages\/broken\/index\.ts:6:/),
    expect.stringMatching(/^templates \w+ COSSACK_TEMPLATE_\w+ src\/pages\/broken\/index\.ts:13:/),
    expect.stringMatching(/^browser-code error COSSACK_HANDLER_UNDECORATED src\/pages\/broken\/index\.ts:/),
    expect.stringMatching(/^types error TS2769 src\/pages\/wrong-prop\/index\.ts:8:/),
    'browser-code error COSSACK_SERVER_INPUT_MISSING src/pages/broken/index.ts:10',
  ]));
  expect((await check(root, ['routes'])).data.scope).toBe('routes');
}, 180_000);
