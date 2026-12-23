import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { normalizePath, type Plugin } from 'vite';

export function workspaceDependencies(directories: readonly string[]): Plugin {
  const files = directories.flatMap(directory => {
    const visit = (directory: string): string[] => readdirSync(directory, { withFileTypes: true })
      .flatMap(entry => entry.isDirectory() ? visit(join(directory, entry.name))
        : /\.(?:mjs|cjs|js|json)$/.test(entry.name) ? [join(directory, entry.name)] : []);
    return visit(directory);
  }).sort();
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(normalizePath(file));
    hash.update('\0');
    hash.update(readFileSync(file));
    hash.update('\0');
  }
  return {
    // Vite puts plugin names in its cache key, so a rebuilt library clears the cache.
    name: `cossack-workspace-dependencies:${hash.digest('hex')}`,
    apply: 'serve',
    configResolved(config) {
      config.configFileDependencies.push(...files.map(normalizePath));
    },
  };
}
