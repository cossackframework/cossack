import { expect, it } from 'vitest';
import fs from 'node:fs/promises';

it('ships editor snippets that are valid JSON', async () => {
  const source = await fs.readFile(new URL('../template/.vscode/cossack.code-snippets', import.meta.url), 'utf8');
  expect(Object.keys(JSON.parse(source)).length).toBeGreaterThan(20);
});
