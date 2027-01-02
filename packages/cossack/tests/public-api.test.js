import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const IMPORT = /(?:from|import|import\(|@import|@source) ?['"]((?:@cossackframework\/|cossack\/)[^'"]+)['"]/g;

/** Exports that only Cossack's own packages use. Add an entry here or to docs/versioning.md. */
const INTERNAL = {
  cossack: ['src/*', 'bin/*'],
  core: ['internal', 'storage-capabilities', 'runtime-capabilities', 'server-diagnostics', 'static-assets', 'prebundle-dependencies', 'removed-methods', 'hooks', 'routes'],
  framework: ['storage-capabilities', 'runtime-capabilities', 'vite-plugin', 'vite-security-plugin', 'vite-ssg-plugin',
    'ssg-renderer', 'ssg-config', 'route-ids', 'page-inspection', 'route-codegen', 'package-mounts', 'plugin-sources', 'plugin-isolation',
    'development-traces', 'config-codegen', 'config-inspection', 'config-preflight', 'build-budgets', 'deployment-artifact',
    'vite-build-budgets', 'schedules-inspection', 'workflows-inspection', 'security-check'],
  renderer: ['attributes', 'template', 'diagnostics'],
  'node-adapter': ['vite'],
  database: ['romedb', 'cli'],
  romedb: ['values', 'testing', 'dev'],
  cms: ['internal', 'server/internal', 'updates', 'isolate', 'node', 'storage', 'vite', 'app/*', 'app/cms/blocks.css'],
  dashboard: ['app/*'],
  scaffold: ['', 'registry', 'plugins'],
};

async function filesIn(directory, extension) {
  const names = await fs.readdir(path.join(root, directory), { recursive: true });
  return names.filter(name => extension.test(name) && !name.includes('node_modules')).map(name => path.join(root, directory, name));
}

const publicImports = async () => new Set([...(await fs.readFile(path.join(root, 'docs/versioning.md'), 'utf8')).split('## Public API')[1]
  .matchAll(/`((?:@cossackframework\/|cossack\/)[^`]+)`/g)].map(match => match[1]));

it('lists every export as public or internal', async () => {
  const documented = await publicImports();
  const exported = new Set(), internal = new Set();
  for (const directory of await fs.readdir(path.join(root, 'packages'))) {
    const manifest = await fs.readFile(path.join(root, 'packages', directory, 'package.json'), 'utf8').then(JSON.parse, () => null);
    if (!manifest || manifest.private) continue;
    for (const key of Object.keys(manifest.exports)) if (key !== './package.json') exported.add(manifest.name + key.slice(1));
    for (const entry of INTERNAL[directory] ?? []) internal.add(manifest.name + (entry && `/${entry}`));
  }
  expect([...exported].filter(name => !documented.has(name) && !internal.has(name))).toEqual([]);
  const matches = name => exported.has(name) || [...exported].some(entry => entry.endsWith('/*') && name.startsWith(entry.slice(0, -1)));
  expect([...documented, ...internal].filter(name => !matches(name))).toEqual([]);
  expect([...documented].filter(name => internal.has(name))).toEqual([]);
});

it('uses only public imports in the documentation and in new projects', async () => {
  const documented = await publicImports();
  const files = [...await filesIn('docs', /\.md$/), ...await filesIn('skills', /\.md$/), ...await filesIn('packages/scaffold/template', /\.(ts|js|css)$/)];
  const wrong = [];
  for (const file of files) {
    for (const [, name] of (await fs.readFile(file, 'utf8')).matchAll(IMPORT)) {
      if (!/^@cossackframework\/solar-icons\//.test(name) && !name.includes('<') && !documented.has(name)) wrong.push(`${path.relative(root, file)}: ${name}`);
    }
  }
  expect(wrong).toEqual([]);
});
