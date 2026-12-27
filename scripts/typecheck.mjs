import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

// `tsc --noEmit` at the root does not check the packages.
const root = fileURLToPath(new URL('../', import.meta.url));
const packages = path.join(root, 'packages');
const compiler = path.join(path.dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc');
let failed = false;
for (const entry of readdirSync(packages, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const config = path.join(packages, entry.name, 'tsconfig.json');
    if (!existsSync(config)) continue;
    console.log(`Type checking ${entry.name}`);
    const result = spawnSync(process.execPath, [compiler, '--noEmit', '-p', config], {
        cwd: root,
        stdio: 'inherit',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) failed = true;
}
// The pages that the dashboard and the CMS serve have no tsconfig.json of their own. Their development applications check them.
const cli = path.join(packages, 'cossack/bin/cossack.js');
if (!existsSync(path.join(packages, 'framework/dist'))) console.log('Skipped the dashboard and CMS pages: run pnpm build first.');
else for (const name of ['dashboard', 'cms']) {
    const app = path.join(packages, name, 'app');
    console.log(`Type checking the pages of ${name}`);
    for (const args of [['scripts/sync.mjs'], [cli, 'typecheck']]) {
        const result = spawnSync(process.execPath, args, { cwd: app, stdio: args[0] === cli ? 'inherit' : ['ignore', 'ignore', 'inherit'] });
        if (result.error) throw result.error;
        if (result.status !== 0) { failed = true; break; }
    }
}
if (failed) process.exit(1);
