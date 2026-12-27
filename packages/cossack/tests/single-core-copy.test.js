import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const packages = fileURLToPath(new URL('../../', import.meta.url));

it.each(['node-adapter', 'test-utils', 'ui', 'framework', 'database'])('%s imports core and does not bundle it', async name => {
  const dist = path.join(packages, name, 'dist');
  const files = (await fs.readdir(dist, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile() && /\.m?js$/.test(entry.name)).map(entry => path.join(entry.parentPath, entry.name));
  expect(files.length).toBeGreaterThan(0);
  const copies = [];
  for (const file of files) if ((await fs.readFile(file, 'utf8')).includes('__cossack_rpc_cancellations')) copies.push(file);
  expect(copies).toEqual([]);
});
