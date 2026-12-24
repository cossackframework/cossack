import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const repositoryModules = resolve(import.meta.dirname, '../../../../node_modules');

export async function linkCloudflarePackages(root: string) {
  await mkdir(join(root, 'node_modules/@cloudflare'), { recursive: true });
  for (const name of ['@cloudflare/vite-plugin', 'cf']) {
    await symlink(join(repositoryModules, name), join(root, 'node_modules', name), 'junction');
  }
}

const worker = { name: 'fixture', compatibilityDate: '2026-06-06' };

/** `modes` replaces fields of the Worker in one mode. */
export async function writeCloudflareConfig(root: string, fields: object = {}, modes: Record<string, object> = {}) {
  await writeFile(join(root, 'cloudflare.config.ts'), `import { defineConfig } from 'cf/config';
const modes: Record<string, object> = ${JSON.stringify(modes)};
export default defineConfig(({ mode }) => ({ worker: { ...${JSON.stringify({ ...worker, ...fields })}, ...modes[mode] } }) as any);
`);
}

/** Writes the files that a build of the Cloudflare Vite plugin leaves. */
export async function writeCloudflareOutput(root: string, fields: object = {}, mode = 'production') {
  const directory = join(root, '.cloudflare/output/v1/workers/default');
  await mkdir(directory, { recursive: true });
  await writeFile(join(root, '.cloudflare/output/v1/config.json'), JSON.stringify({ buildContext: { mode, isPreview: false } }));
  await writeFile(join(directory, 'worker.config.json'), JSON.stringify({ ...worker, ...fields }));
  return directory;
}
