// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { build } from 'vite';
import { clientBuild } from '../src/root';

it('names another build when only a page that loads later has changed', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-client-build-'));
  try {
    await fs.mkdir(path.join(root, 'src/client'), { recursive: true });
    await fs.writeFile(path.join(root, 'src/client/entry-client.ts'), "document.title = 'app'; void import('../page').then(page => page.default());");
    const name = async (text: string) => {
      await fs.writeFile(path.join(root, 'src/page.ts'), `import { part } from './part';\nexport default () => part();`);
      await fs.writeFile(path.join(root, 'src/part.ts'), `export const part = () => { document.body.textContent = '${text}'; };`);
      await build({ root, configFile: false, logLevel: 'silent', build: { manifest: true, rollupOptions: { input: 'src/client/entry-client.ts' } } });
      return clientBuild(JSON.parse(await fs.readFile(path.join(root, 'dist/.vite/manifest.json'), 'utf8')));
    };
    const first = await name('one');
    expect(first).toMatch(/^assets\/entry-client-/);
    expect(await name('one')).toBe(first);
    expect(await name('two')).not.toBe(first);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
