// @vitest-environment node
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { it } from 'vitest';

it.each(['settings-types', 'settings-untyped'])('checks the global functions in %s', async fixture => {
    const require = createRequire(import.meta.url);
    const tsc = path.join(path.dirname(require.resolve('typescript/package.json')), 'bin/tsc');
    const project = fileURLToPath(new URL(`./fixtures/${fixture}/tsconfig.json`, import.meta.url));
    try { await promisify(execFile)(process.execPath, [tsc, '-p', project], { timeout: 60000 }); }
    catch (error: any) { throw new Error(`The type checks failed:\n${error.stdout}\n${error.stderr}`); }
}, 70000);
