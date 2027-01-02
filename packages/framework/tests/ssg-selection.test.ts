// @vitest-environment node
import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { routesWithoutSsg } from '../src/ssg-selection';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });

async function select(pages: Record<string, string>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-ssg-selection-'));
  roots.push(root);
  await fs.writeFile(path.join(root, 'package.json'), '{}');
  for (const [file, source] of Object.entries(pages)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), source);
  }
  return routesWithoutSsg(root, Object.keys(pages).map(file => '/' + file));
}
const page = (options: string, before = '') => `import { Cossack, Page } from '@cossackframework/core';
${before}
@Page(${options})
export default class Home extends Cossack {}
`;

it('reports every route as skipped when no page has ssg', async () => {
  expect(await select({
    'src/pages/index.ts': page(''),
    'src/pages/live/index.ts': page("{ transport: 'sse', ssg: false }"),
    'src/pages/hook/index.ts': "import { defineApi } from '@cossackframework/framework/api';\nexport const POST = defineApi({ handler: ({ c }) => c.text('ok') });",
    'src/pages/404/index.ts': page('options', 'const options = {};'),
  })).toEqual(expect.arrayContaining([expect.objectContaining({ routePath: '/', sourceFile: '/src/pages/index.ts', status: 'skipped',
    diagnostic: expect.objectContaining({ code: 'COSSACK_SSG_NOT_SELECTED' }) })]));
});

it.each([
  ['ssg: true', { 'src/pages/index.ts': page('{ ssg: true }') }],
  ['ssg options', { 'src/pages/index.ts': page("{ ssg: { priority: '1' } }") }],
  ['options from a variable', { 'src/pages/index.ts': page('options', 'const options = { ssg: true };') }],
  ['spread options', { 'src/pages/index.ts': page('{ ...shared }', 'const shared = { ssg: true };') }],
  ['a computed value', { 'src/pages/index.ts': page('{ ssg: enabled }', 'const enabled = true;') }],
  ['no @Page', { 'src/pages/index.ts': "export { default } from '../home';" }],
  ['a Markdown page', { 'src/pages/index.ts': page(''), 'src/pages/about.md': '# About' }],
])('leaves the decision to the renderer for %s', async (_name, pages) => {
  expect(await select(pages as Record<string, string>)).toBeNull();
});
