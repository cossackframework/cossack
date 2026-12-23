import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const clientEntry = readFileSync(join(__dirname, '../src/client/app.ts'), 'utf8');

describe('client entry must stay Node-free', () => {
    it('does not import config-globals (which transitively imports node:async_hooks)', () => {
        expect(clientEntry).not.toMatch(/['"]\.\.\/config-globals['"]/);
    });

    it('still imports i18n-globals (those are client-safe)', () => {
        expect(clientEntry).toMatch(/['"]\.\.\/i18n-globals(?:\.js)?['"]/);
    });
});
