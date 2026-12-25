import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { expect } from 'vitest';

async function freePort() {
  const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const { port } = server.address(); await new Promise(resolve => server.close(resolve)); return port;
}

/** Runs `vite preview` in its own process. `@cloudflare/test-server` cannot keep storage after a restart. */
export async function startPreview(root, isReady) {
  const vite = path.join(path.dirname(createRequire(path.join(root, 'package.json')).resolve('vite/package.json')), 'bin/vite.js');
  const port = await freePort();
  const child = spawn(process.execPath, [vite, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root, detached: process.platform !== 'win32', shell: false, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'production', VITEST: '', CLOUDFLARE_ENV: '', CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_CF_FETCH_ENABLED: 'false', CI: 'true',
      CLOUDFLARE_DEV_REGISTRY_PATH: path.join(root, '.cloudflare/registry') },
  });
  let stopped = false, output = '';
  const closed = new Promise(resolve => { for (const event of ['close', 'error']) child.once(event, () => { stopped = true; resolve(); }); });
  const kill = () => { try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch {} };
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; if (output.length > 2 * 1024 * 1024) kill(); });
  const deadline = setTimeout(kill, 120000); deadline.unref();
  const stop = async () => { if (!stopped) kill(); await closed; clearTimeout(deadline); };
  const origin = `http://127.0.0.1:${port}`;
  try {
    await expect.poll(async () => {
      if (stopped) throw new Error(`The preview server stopped before it was ready: ${output}`);
      try { return await isReady(origin); } catch { return false; }
    }, { timeout: 30000 }).toBe(true);
    return { origin, pid: child.pid, stop };
  } catch (error) { await stop(); throw error; }
}
