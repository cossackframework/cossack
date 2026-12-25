import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { renderCloudflareConfig } from '@cossackframework/scaffold';
import { ensureWorkerLoader, pluginRuntime, runtimeLine } from '../src/plugin-isolation.js';

const roots = [];
afterEach(async () => { for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true }); });

async function project(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-isolation-'));
  roots.push(root);
  for (const [file, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), content);
  }
  return root;
}

const manifest = (extra = {}) => JSON.stringify({ name: 'desk', version: '1.0.0', ...extra });

describe('isolated plugins in the CLI', () => {
  it('says where a rendered plugin runs, from its files and the runtime', async () => {
    const cloudflare = await project({ '.cossack/scaffold.json': '{"adapter":"cloudflare"}', 'src/plugins/desk/plugin.json': manifest(), 'src/plugins/desk/server.ts': 'export {}' });
    const isolated = await pluginRuntime(cloudflare, 'desk');
    expect(isolated).toMatchObject({ mode: 'isolated', server: true, runtime: 'cloudflare' });
    expect(runtimeLine('desk', isolated)).toBe('desk runs isolated: its server code gets a Worker of its own, and reaches only what it is granted.');
    await fs.writeFile(path.join(cloudflare, 'src/plugins/desk/ui.ts'), 'export {}');
    expect(runtimeLine('desk', await pluginRuntime(cloudflare, 'desk'))).toBe('desk runs in the application. It has ui.ts, which runs in the application. Its permissions are checked at build, not enforced.');
    const node = await project({ '.cossack/scaffold.json': '{"adapter":"node"}', 'src/plugins/desk/plugin.json': manifest(), 'src/plugins/desk/server.ts': 'export {}' });
    expect(await pluginRuntime(node, 'desk')).toMatchObject({ mode: 'app', reason: 'Node.js has no Worker Loader, so its server code runs in the application.' });
    const inApp = await project({ '.cossack/scaffold.json': '{"adapter":"cloudflare"}', 'src/plugins/desk/plugin.json': manifest({ isolation: false }), 'src/plugins/desk/server.ts': 'export {}' });
    expect(await pluginRuntime(inApp, 'desk')).toMatchObject({ mode: 'app', reason: 'It was added with --in-app.' });
  });

  it('adds the Worker Loader binding once, and keeps comments', async () => {
    const { text } = renderCloudflareConfig({ name: 'app', main: 'src/index.ts', compatibility_date: '2026-06-06', vars: { APP_URL: 'https://app.test' } });
    const root = await project({ 'cloudflare.config.ts': `// The application's Worker.\n${text}` });
    const file = path.join(root, 'cloudflare.config.ts');
    expect(await ensureWorkerLoader(root)).toBe(file);
    expect(await fs.readFile(file, 'utf8')).toBe(`// The application's Worker.\n${text.replace('env: {\n', 'env: {\n      LOADER: bindings.workerLoader(),\n')}`);
    expect(await ensureWorkerLoader(root)).toBeNull();
  });

  it('leaves configurations it cannot edit to people', async () => {
    const root = await project({ 'cloudflare.config.ts': "export { default } from './deploy/config.ts';\n" });
    await expect(ensureWorkerLoader(root)).rejects.toMatchObject({ code: 'COSSACK_CONFIG_EDIT_UNSUPPORTED', message: expect.stringContaining('LOADER: bindings.workerLoader()') });
    expect(await ensureWorkerLoader(await project({}))).toBeNull();
  });
});
