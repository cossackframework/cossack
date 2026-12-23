import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderRecipe, resolveRecipe, writeManifest } from '@cossackframework/scaffold';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const statePath = path.join(root, '.cossack/sync.json');
const WORKSPACE_PACKAGES = /^(?:@cossackframework\/(?!solar-icons)[^/]+|cossack)$/;
const SKIPPED = new Set(['package.json', 'pnpm-workspace.yaml', '.gitignore', 'README.md', 'AGENTS.md']);

const manifest = JSON.parse(await fs.readFile(path.join(root, 'cossack-recipe.json'), 'utf8'));
const tracked = rel => !manifest.rendered.includes(rel) && manifest.served.some(entry => entry.endsWith('/') ? rel.startsWith(entry) : rel === entry);

const recipe = resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms'] });
const rendered = await renderRecipe(recipe, { projectName: 'Cossack', servedFiles: true });
const vite = rendered.get('vite.config.ts');
rendered.set('vite.config.ts', { ...vite, content: Buffer.from(vite.content.toString('utf8')
  .replace("import { cossackApp } from 'cossack/vite';", "import { cossackApp } from 'cossack/vite';\nimport { cossackVite } from '@cossackframework/cms/vite';")
  .replace('export default cossackApp({\n', 'export default cossackApp({\n  parts: [cossackVite],\n')) });
const tsconfig = rendered.get('tsconfig.json');
rendered.set('tsconfig.json', { ...tsconfig, content: Buffer.from(JSON.stringify({ ...JSON.parse(tsconfig.content.toString('utf8')), exclude: ['src/cms/worker.ts'] }, null, 2) + '\n') });

const previous = JSON.parse(await fs.readFile(statePath, 'utf8').catch(() => '{"files":[]}'));
const written = [];
let changed = 0;
for (const [rel, entry] of rendered) {
  if (tracked(rel) || SKIPPED.has(rel)) continue;
  const target = path.join(root, rel);
  if (rel === '.env') {
    if (await exists(target)) continue;
    await write(target, entry.content);
    changed++;
    continue;
  }
  written.push(rel);
  const current = await fs.readFile(target).catch(() => null);
  if (current && Buffer.compare(current, entry.content) === 0) continue;
  await write(target, entry.content);
  changed++;
}

let removed = 0;
for (const rel of previous.files ?? []) {
  if (written.includes(rel)) continue;
  await fs.rm(path.join(root, rel), { force: true });
  removed++;
}

await syncPackageJson(rendered.get('package.json').content.toString('utf8'));
await writeManifest(root, recipe, rendered);
await fs.mkdir(path.dirname(statePath), { recursive: true });
await fs.writeFile(statePath, JSON.stringify({ files: written.sort() }, null, 2) + '\n');
console.log(`[cms-app] shell synced from the scaffold: ${changed} file(s) written, ${removed} removed, ${written.length} rendered.`);

async function syncPackageJson(renderedSource) {
  const file = path.join(root, 'package.json');
  const current = JSON.parse(await fs.readFile(file, 'utf8'));
  const generated = JSON.parse(renderedSource);
  const workspace = deps => Object.fromEntries(Object.entries(deps ?? {}).map(([name, version]) => [name, WORKSPACE_PACKAGES.test(name) ? 'workspace:*' : version]));
  const next = {
    ...current,
    dependencies: workspace(generated.dependencies),
    devDependencies: { ...workspace(generated.devDependencies), '@cossackframework/scaffold': 'workspace:*' },
  };
  const source = JSON.stringify(next, null, 2) + '\n';
  if (source !== await fs.readFile(file, 'utf8')) {
    await fs.writeFile(file, source);
    console.log('[cms-app] package.json dependencies updated from the recipe; run `pnpm install` and commit it.');
  }
}

async function write(target, content) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content);
}

async function exists(file) {
  return fs.access(file).then(() => true, () => false);
}
