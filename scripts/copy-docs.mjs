// Copies the documentation into the cossack package, for `cossack docs`.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = path.join(root, 'packages/cossack/docs');
await fs.rm(target, { recursive: true, force: true });
await fs.cp(path.join(root, 'docs'), target, { recursive: true, filter: async source => (await fs.stat(source)).isDirectory() ? path.basename(source) !== 'images' : source.endsWith('.md') });
