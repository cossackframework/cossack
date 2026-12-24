import { createTestHarness } from './fixtures/test-harness.js';
import { builtWranglerConfig } from './fixtures/cloudflare-project.js';
import { it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { scaffoldLinkedApp } from './fixtures/linked-app.js';
import { writeProductionSourceMapFixture, verifyProductionSourceMap } from './fixtures/production-source-maps.js';

const execute = promisify(execFile);

it.each([{ features: [] }, { features: ['workflows'] }])('resolves a real workerd production fault with features $features', async ({ features }) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-production-source-maps-'));
  const gate = process.env.COSSACK_SOURCE_MAPS_INSTALLED_ROOT;
  let harness;
  try {
    let root;
    if (gate) {
      root = path.join(parent, 'app');
      await execute(process.execPath, [path.join(gate, 'node_modules/cossack/bin/cossack.js'), 'create', 'app', '--adapter', 'cloudflare', '--preset', 'minimal', ...(features.length ? ['--features', features.join(',')] : []), '--yes', '--json'], {
        cwd: parent, timeout: 30000, env: { ...process.env, COSSACK_DISABLE_UPDATE_CHECK: '1' },
      });
      await fs.symlink(path.join(gate, 'node_modules'), path.join(root, 'node_modules'), 'junction');
    } else {
      root = await scaffoldLinkedApp(parent, { adapter: 'cloudflare', features, packages: ['framework', 'core', 'renderer', 'scaffold'] });
    }
    const fixture = await writeProductionSourceMapFixture(root);
    const require = createRequire(path.join(root, 'package.json'));
    const vite = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js');
    await execute(process.execPath, [vite, 'build'], { cwd: root, timeout: 120000, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, NODE_ENV: 'production', VITEST: '', CLOUDFLARE_ENV: '', WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_CF_FETCH_ENABLED: 'false' } });
    harness = createTestHarness({ root, workers: [{ configPath: builtWranglerConfig(root) }] });
    const { url } = await harness.listen();
    const resolved = await verifyProductionSourceMap(root, new URL(url).origin, fixture);
    expect(resolved.file).toContain(fixture.relative);
    expect(resolved.line).toBe(2);
  } finally {
    try { await harness?.close(); }
    finally { await fs.rm(parent, { recursive: true, force: true }); }
  }
}, 180000);
