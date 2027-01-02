import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

const template = fileURLToPath(new URL('../template', import.meta.url));
const config = JSON.parse(await fs.readFile(path.join(template, '.prettierrc.json'), 'utf8'));
const format = (source, filepath = 'view.ts') => prettier.format(source, { ...config, filepath });

describe('generated application formatting', () => {
  it('formats every template source idempotently', async () => {
    const files = (await fs.readdir(path.join(template, 'src'), { recursive: true })).filter(file => file.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      const source = await fs.readFile(path.join(template, 'src', file), 'utf8');
      const once = await format(source, file);
      expect(await format(once, file), file).toBe(once);
    }
  }, 120_000);

  it('formats html templates, writes component() on several lines, and stays idempotent', async () => {
    const source = `import { component, html } from '@cossackframework/renderer';
import { Button, Card } from '@cossackframework/ui';
export const view = (title: string, save: () => void) => html\`
  <main>
      \${component(Card, { hoverable: true, padding: 'sm', title }, html\`
    <h2>\${title}</h2>
        \${component(Button, { variant: 'ghost', '@click': save }, 'Save')}
      \`)}
  </main>
\`;
export const plain = (name: string) => html\`<div class="a"   id="x"><p>Hello \${name}</p><input type="text" .value=\${name} ?disabled=\${!name}></div>\`;
`;
    const once = await format(source);
    expect(await format(once)).toBe(once);
    expect(once).toContain('<div class="a" id="x">\n');
    expect(once).toContain('<input type="text" .value=${name} ?disabled=${!name} />');
    expect(once).toContain(`    \${component(
      Card,
      { hoverable: true, padding: 'sm', title },
      html\`
        <h2>\${title}</h2>
        \${component(Button, { variant: 'ghost', '@click': save }, 'Save')}
      \`,
    )}
`);
  });
});
