import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isEntry } from '../src/application';

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true }); });

it('knows the entry when the script path goes through a symbolic link', () => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'cossack-entry-')));
    folders.push(folder);
    const real = path.join(folder, 'server.js'), link = path.join(folder, 'current.js');
    writeFileSync(real, '');
    symlinkSync(real, link);
    expect(isEntry(pathToFileURL(real).href, real)).toBe(true);
    expect(isEntry(pathToFileURL(real).href, link)).toBe(true);
    expect(isEntry(pathToFileURL(real).href, path.join(folder, 'missing.js'))).toBe(false);
});
