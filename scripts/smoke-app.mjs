// Packs the workspace, then creates, builds and starts a Node.js application from it.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseDocument } from 'yaml';

const root = fileURLToPath(new URL('../', import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), 'cossack-smoke-'));
const app = join(temporary, 'app');
const port = 4899;
const origin = `http://localhost:${port}`;

function run(command, cwd) {
  console.log(`> ${command}`);
  const result = spawnSync(command, { cwd, stdio: 'inherit', shell: true });
  if (result.status !== 0) throw new Error(`${command} failed with exit code ${result.status}`);
}

let server;
try {
  const tarballs = join(temporary, 'tarballs');
  mkdirSync(tarballs);
  const overrides = {};
  for (const directory of readdirSync(join(root, 'packages'))) {
    const packageRoot = join(root, 'packages', directory);
    if (!existsSync(join(packageRoot, 'package.json'))) continue;
    const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
    if (manifest.private) continue;
    const before = new Set(readdirSync(tarballs));
    run(`pnpm --config.ignore-scripts=true pack --pack-destination "${tarballs}"`, packageRoot);
    const file = readdirSync(tarballs).find(entry => !before.has(entry));
    overrides[manifest.name] = pathToFileURL(join(tarballs, file)).href.replace(/^file:\/\/(\/(?=[A-Za-z]:))?/, 'file:');
  }

  run(`node "${join(root, 'packages/cossack/bin/cossack.js')}" create app --adapter=node --preset=minimal --yes`, temporary);
  const workspaceFile = join(app, 'pnpm-workspace.yaml');
  const workspace = parseDocument(readFileSync(workspaceFile, 'utf8'));
  for (const [name, target] of Object.entries(overrides)) workspace.setIn(['overrides', name], target);
  writeFileSync(workspaceFile, workspace.toString());
  run('pnpm install --no-frozen-lockfile', app);
  run('pnpm run typecheck', app);
  run('pnpm run build', app);

  server = spawn(process.execPath, ['dist/server/index.js'], {
    cwd: app, stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'production', HOST: 'localhost', PORT: String(port), APP_URL: origin, APP_SECRET: 'smoke-test-only-0123456789abcdef0123' },
  });
  let html;
  for (let attempt = 0; attempt < 60 && html === undefined; attempt++) {
    await delay(500);
    if (server.exitCode !== null) throw new Error(`The server stopped with exit code ${server.exitCode}`);
    html = await fetch(origin).then(response => response.ok ? response.text() : undefined, () => undefined);
  }
  if (!html?.includes('id="cossack-state"')) throw new Error('The server did not answer with a page.');
  const script = html.match(/<script type="module"[^>]*src="([^"]+)"/)?.[1];
  const asset = script && await fetch(new URL(script, origin));
  if (!asset?.ok) throw new Error(`The server did not serve the client script ${script}.`);
  console.log('The application works.');
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await new Promise(resolve => server.once('exit', resolve));
  }
  rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
