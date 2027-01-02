import { afterEach, expect, it } from 'vitest';
import { build } from 'vite';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cossackPages } from '@cossackframework/framework/vite-plugin';

const packages = path.resolve(import.meta.dirname, '../..');
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });

async function project(page: string) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-template-build-'));
  roots.push(root);
  await fs.mkdir(path.join(root, 'node_modules/@cossackframework'), { recursive: true });
  await fs.symlink(path.join(packages, 'cossack'), path.join(root, 'node_modules/cossack'), 'junction');
  await fs.symlink(path.join(packages, 'core'), path.join(root, 'node_modules/@cossackframework/core'), 'junction');
  await fs.symlink(path.join(packages, 'renderer'), path.join(root, 'node_modules/@cossackframework/renderer'), 'junction');
  await fs.writeFile(path.join(root, 'package.json'), '{"name":"template-build","private":true,"type":"module"}');
  await fs.writeFile(path.join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
    target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler', strict: true, noEmit: true, skipLibCheck: true,
    lib: ['ESNext', 'DOM', 'DOM.Iterable'] }, include: ['src/**/*.ts'] }));
  await fs.mkdir(path.join(root, 'src/pages'), { recursive: true });
  await fs.writeFile(path.join(root, 'src/pages/index.ts'), page);
  await fs.writeFile(path.join(root, 'entry.js'), 'export const entry = true;');
  return root;
}

const buildProject = (root: string, templateDiagnostics?: boolean) => build({
  root, configFile: false, logLevel: 'silent', plugins: [cossackPages({ templateDiagnostics })],
  build: { write: false, minify: false, lib: { entry: path.join(root, 'entry.js'), formats: ['es'] } },
});

it('fails the build with the file, line and column of each template error', async () => {
  const root = await project(`import { html } from '@cossackframework/core';
export const view = (label: string) => html\`
  <button type="sumbit" ?disabled=\${label}>Save</button>\`;
`);
  await expect(buildProject(root)).rejects.toMatchObject({
    message: expect.stringMatching(/src\/pages\/index\.ts:3:11 - error COSSACK_TEMPLATE_ATTRIBUTE_TYPE[^]*src\/pages\/index\.ts:3:37 - error COSSACK_TEMPLATE_BOOLEAN_BINDING/),
  });
}, 120_000);

it('builds clean templates, and skips checks when disabled', async () => {
  const clean = await project(`import { html } from '@cossackframework/core';
export const view = (label: string) => html\`<button type="submit" title=\${label}>Save</button>\`;
`);
  await expect(buildProject(clean)).resolves.toBeDefined();
  const broken = await project(`import { html } from '@cossackframework/core';
export const view = () => html\`<div />\`;
`);
  await expect(buildProject(broken, false)).resolves.toBeDefined();
}, 120_000);

it('starts its worker without the options of an inline script', async () => {
  const { workerExecArgv } = await import('../src/vite-template-diagnostics.ts');
  expect(workerExecArgv(['--input-type=module', '-e', 'await server.listen()', '--max-old-space-size=4096'])).toEqual(['--max-old-space-size=4096']);
  expect(workerExecArgv(['--eval=1', '--print', '2', '--conditions=development'])).toEqual(['--conditions=development']);
  expect(workerExecArgv([])).toEqual([]);
});

it('reports development diagnostics as files change, and when they clear', async () => {
  const { startDevelopmentTemplateChecks } = await import('../src/vite-template-diagnostics.ts');
  const root = await project(`import { html } from '@cossackframework/core';
export const view = () => html\`<div colour="red"></div>\`;
`);
  const reports: { file: string; codes: string[] }[] = [];
  let notify: () => void = () => {};
  const next = () => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no template report')), 60_000);
    notify = () => { clearTimeout(timer); resolve(); };
  });
  const warnings: string[] = [];
  let report = next();
  const checks = startDevelopmentTemplateChecks(root, (file, diagnostics) => {
    reports.push({ file, codes: diagnostics.map(diagnostic => `${diagnostic.source} ${diagnostic.code}`) });
    notify();
  }, message => warnings.push(message))!;
  try {
    await report;
    expect(reports).toEqual([{ file: 'src/pages/index.ts', codes: ['src/pages/index.ts:2:37 COSSACK_TEMPLATE_UNKNOWN_ATTRIBUTE'] }]);
    report = next();
    await fs.writeFile(path.join(root, 'src/pages/index.ts'), `import { html } from '@cossackframework/core';
export const view = () => html\`<div class="red"></div>\`;
`);
    checks.changed([path.join(root, 'src/pages/index.ts')]);
    await report;
    expect(reports.at(-1)).toEqual({ file: 'src/pages/index.ts', codes: [] });
    expect(warnings).toEqual([]);
  } finally {
    checks.close();
  }
}, 120_000);

it('fails the build on a component tag, and shows component()', async () => {
  const root = await project(`import { html } from '@cossackframework/core';
import { Card } from './card';
export const view = () => html\`<\${Card} padding="sm">Body</\${Card}>\`;
`);
  await fs.writeFile(path.join(root, 'src/pages/card.ts'), `import { CossackElement } from '@cossackframework/renderer';
export class Card extends CossackElement<{ padding?: 'sm' | 'lg' }> {}
`);
  await expect(buildProject(root)).rejects.toMatchObject({
    message: expect.stringContaining('src/pages/index.ts:3:32 - error COSSACK_TEMPLATE_COMPONENT_TAG: A binding cannot be a tag name. Write ${component(Card, { ... }, children)} instead of <${Card}>.'),
  });
}, 120_000);

it('writes nothing after a template error', async () => {
  const root = await project(`import { html } from '@cossackframework/core';
export const view = () => html\`<div colour="red" ?hidden=\${'x'}></div>\`;
`);
  await fs.mkdir(path.join(root, 'dist'));
  await fs.writeFile(path.join(root, 'dist/previous.js'), 'previous');
  await expect(build({ root, configFile: false, logLevel: 'silent', plugins: [cossackPages()],
    build: { minify: false, lib: { entry: path.join(root, 'entry.js'), formats: ['es'] } } })).rejects.toThrow('COSSACK_TEMPLATE_BOOLEAN_BINDING');
  expect(await fs.readdir(path.join(root, 'dist'))).toEqual(['previous.js']);
}, 120_000);

it('shares one check between the environments of a build, and starts a new one for the next build', async () => {
  const { buildTemplateCheck } = await import('../src/vite-template-diagnostics.ts');
  const root = await project(`import { html } from '@cossackframework/core';
export const view = () => html\`<div colour="red"></div>\`;
`);
  const client = buildTemplateCheck(root, 'client');
  const server = buildTemplateCheck(root, 'ssr');
  expect([client.first, server.first]).toEqual([true, false]);
  const result = await client.result();
  expect(await server.result()).toBe(result);
  expect(result).toMatchObject({ errors: [{ code: 'COSSACK_TEMPLATE_UNKNOWN_ATTRIBUTE' }], warnings: [] });
  await fs.writeFile(path.join(root, 'src/pages/index.ts'), 'export const view = 1;');
  const next = buildTemplateCheck(root, 'client');
  expect(next.first).toBe(true);
  expect(await next.result()).toEqual({ errors: [], warnings: [] });
}, 120_000);
