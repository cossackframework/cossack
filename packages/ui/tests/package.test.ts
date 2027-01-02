import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const packageJson = JSON.parse(
  readFileSync(resolve(__dirname, '..', 'package.json'), 'utf8'),
);

describe('published package contract', () => {
  it('exports compiled JavaScript and declaration files', () => {
    expect(packageJson.main).toBe('./dist/index.js');
    expect(packageJson.module).toBe('./dist/index.js');
    expect(packageJson.types).toBe('./dist/index.d.ts');
    expect(packageJson.exports['.']).toEqual({
      types: './dist/index.d.ts',
      import: './dist/index.js',
    });
    expect(packageJson.exports['./blocks']).toEqual({
      types: './dist/blocks/index.d.ts',
      import: './dist/blocks/index.js',
    });
    expect(packageJson.files).toContain('dist');
    expect(packageJson.files).toContain('src/internal');
  });

  it('keeps blocks opt-in and emits their declarations', () => {
    const mainDeclaration = readFileSync(resolve(__dirname, '..', 'dist/index.d.ts'), 'utf8');
    const blocksDeclaration = readFileSync(
      resolve(__dirname, '..', 'dist/blocks/index.d.ts'),
      'utf8',
    );
    expect(mainDeclaration).not.toContain("from './blocks");
    expect(blocksDeclaration).toContain('AuthForm');
    expect(blocksDeclaration).toContain('CommandPalette');
    expect(blocksDeclaration).toContain('DashboardStat');
    expect(blocksDeclaration).toContain('SettingsPanel');
  });

  it('continues publishing every exported theme stylesheet', () => {
    expect(packageJson.files).toContain('src/theme');
    for (const [subpath, target] of Object.entries(packageJson.exports)) {
      if (subpath.startsWith('./theme/')) {
        expect(target).toBe(`./src/${subpath.slice(2)}`);
      }
    }
  });

  it('exports one native select and one accordion section component', async () => {
    const ui: Record<string, unknown> = await import('../src/index');
    expect(ui).not.toHaveProperty('Select');
    expect(ui).not.toHaveProperty('AccordionItem');
    expect((ui.NativeSelect as { name: string }).name).toBe('NativeSelect');
    expect((ui.Accordion as { name: string }).name).toBe('Accordion');
  }, 30000);

  it('builds before publishing', () => {
    expect(packageJson.scripts.prepublishOnly).toBe('pnpm run build');
  });

  it('styles its components without utility classes', () => {
    const source = resolve(__dirname, '..', 'src');
    const foreign = readdirSync(source, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts')).flatMap(file =>
      [...readFileSync(resolve(source, file), 'utf8').matchAll(/class(?:="([^"$]*)"|:\s*["']([^"'$]*)["'])/g)]
        .flatMap(match => (match[1] ?? match[2]).split(/\s+/))
        .filter(name => name && !name.startsWith('cs-')).map(name => `${file}: ${name}`));
    expect(foreign).toEqual([]);
    for (const file of readdirSync(resolve(source, 'theme/components'))) {
      expect(readFileSync(resolve(source, 'theme/components', file), 'utf8'), file).not.toMatch(/var\(--(?:color|tw)-/);
      expect(readFileSync(resolve(source, 'theme/components.css'), 'utf8')).toContain(`"./components/${file}"`);
    }
  });

  it('ships distinct accessible text tokens for tinted semantic surfaces', () => {
    const theme = ['tokens.css', 'theme.css'].map(file => readFileSync(resolve(__dirname, '..', 'src/theme', file), 'utf8')).join('');
    const neutral = readFileSync(
      resolve(__dirname, '..', 'src/theme/themes/neutral.css'),
      'utf8',
    );
    expect(theme).toContain('--success-text:');
    expect(theme).toContain('--warning-text:');
    expect(theme).toContain('--color-success-text: var(--success-text)');
    expect(theme).toContain('--color-warning-text: var(--warning-text)');
    expect(neutral).toContain('--muted-foreground: oklch(0.5 0 0)');
  });
});
