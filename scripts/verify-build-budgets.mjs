import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { changeCloudflareConfig } from '../packages/cossack/tests/fixtures/cloudflare-project.js';
const exec = promisify(execFile);

export async function verifyBuildBudgets(projectDir) {
  const files = ['package.json', 'cloudflare.config.ts', 'vite.config.ts'].map(file => path.join(projectDir, file));
  const saved = await Promise.all(files.map(file => fs.readFile(file, 'utf8')));
  const jobs = path.join(projectDir, '.cossack/budget-jobs.ts');
  const setBudgets = limits => {
    const manifest = JSON.parse(saved[0]);
    return fs.writeFile(files[0], JSON.stringify({ ...manifest, cossack: { ...manifest.cossack, buildBudgets: { uploadKiB: limits, localStartupProfileMs: { error: 100000 } },
      auxiliaryBuildBudgets: [{ worker: 'budget-jobs', budgets: { uploadKiB: { warning: 0.001 } } }] } }));
  };
  const cli = path.join(await fs.realpath(path.join(projectDir, 'node_modules/cossack')), 'bin/cossack.js');
  assert.ok(cli.startsWith(projectDir + path.sep), 'Use the installed CLI.');
  const invoke = async args => {
    const result = await exec(process.execPath, [cli, ...args, '--json'], { cwd: projectDir, timeout: 120000, maxBuffer: 16 * 1024 * 1024 })
      .then(({ stdout }) => ({ code: 0, stdout }), error => error);
    assert.ok(!result.stdout.includes('PRIVATE_BUDGET_SENTINEL'));
    return { code: result.code, ...JSON.parse(result.stdout) };
  };
  try {
    await changeCloudflareConfig(projectDir, config => { Object.assign(config.vars, { APP_URL: 'https://budget-acceptance.example.test', BUDGET_MARKER: 'PRIVATE_BUDGET_SENTINEL' }); });
    await fs.mkdir(path.dirname(jobs), { recursive: true });
    await fs.writeFile(jobs, 'export default { fetch() { return new Response("jobs") } };');
    assert.ok(saved[2].includes('cossackApp({'));
    await fs.writeFile(files[2], saved[2].replace('cossackApp({',
      "cossackApp({ cloudflare: { auxiliaryWorkers: [{ config: { name: 'budget-jobs', entrypoint: './.cossack/budget-jobs.ts', compatibilityDate: '2026-06-06' } }] },"));

    await setBudgets({ warning: 0.001 });
    for (const args of [['build'], ['deploy', '--dry-run']]) {
      const report = await invoke(args);
      assert.equal(report.ok, true, JSON.stringify(report.diagnostics));
      assert.ok(report.diagnostics.some(item => item.code === 'COSSACK_BUILD_BUDGET_EXCEEDED' && item.severity === 'warning'));
      assert.ok(report.data.buildBudgets.measurements.every(item => item.value > 0));
      assert.ok(report.data.auxiliaryBuildBudgets[0].measurements[0].value > 0);
    }
    await setBudgets({ error: 0.001 });
    const rejected = await invoke(['deploy', '--dry-run']);
    assert.equal(rejected.code, 1);
    assert.ok(rejected.diagnostics.some(item => item.code === 'COSSACK_BUILD_BUDGET_EXCEEDED' && item.severity === 'error'));
    assert.deepEqual(rejected.data.steps.map(step => step.name), ['build']);
    console.log('Installed build budgets passed.');
  } finally {
    await fs.rm(jobs, { force: true });
    await Promise.all(files.map((file, index) => fs.writeFile(file, saved[index])));
  }
}
