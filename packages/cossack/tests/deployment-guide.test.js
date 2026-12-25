import { expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '@cossackframework/scaffold';

const docs = new URL('../../../docs/', import.meta.url);

it.each(['deployment.md', 'installation.md'])('shows the generated cloudflare.config.ts in %s', async page => {
  const guide = await fs.readFile(new URL(page, docs), 'utf8');
  const excerpt = guide.match(/```ts\n(import \{ bindings, defineConfig, exports \}[\s\S]*?)```/)[1];
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-guide-'));
  try {
    const { projectDir } = await createApp('my-app', { cwd: parent, adapter: 'cloudflare', preset: 'minimal', interactive: false });
    const generated = await fs.readFile(path.join(projectDir, 'cloudflare.config.ts'), 'utf8');
    const lines = text => text.replace(/APP_URL: .*/, 'APP_URL').split('\n').filter(line => line && !line.includes('APP_LOCALE'));
    expect(lines(excerpt)).toEqual(lines(generated));
  } finally { await fs.rm(parent, { recursive: true, force: true }); }
});
