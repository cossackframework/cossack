import { expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findUncheckedServerMethods } from '../../framework/src/vite-security-plugin';
// @ts-expect-error JavaScript modules of the CLI, without declarations.
import { checkProjectTemplates, formatTemplateDiagnostic } from '../../cossack/src/template-check.js';
// @ts-expect-error JavaScript modules of the CLI, without declarations.
import { lintProjectPlugins, formatPolicyDiagnostic } from '../../cossack/src/plugin-policy.js';

const app = fileURLToPath(new URL('../app', import.meta.url));

it('the served pages and components have no template errors or warnings', () => {
  const { files, diagnostics } = checkProjectTemplates(app, { hints: false });
  expect(files).toBeGreaterThan(100);
  expect(diagnostics.map(formatTemplateDiagnostic)).toEqual([]);
}, 300_000);

it('the served plugins pass the plugin policy lint', async () => {
  const results = await lintProjectPlugins(app);
  expect(results.map((result: { plugin: string }) => result.plugin)).toContain('default-theme');
  expect(results.flatMap((result: { diagnostics: unknown[] }) => result.diagnostics).map(formatPolicyDiagnostic)).toEqual([]);
});

it('every server method that takes arguments has an input schema', () => {
  const source = path.join(app, 'src');
  const files = readdirSync(source, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'));
  expect(files.length).toBeGreaterThan(50);
  const missing = files.flatMap(file => findUncheckedServerMethods(readFileSync(path.join(source, file), 'utf8'), path.join(source, file))
    .map(({ className, method }) => `${file.replaceAll('\\', '/')} ${className}.${method}`));
  // EntryRoom takes every argument as `unknown`, and answers a wrong value with `applied: false` or `reload`.
  expect(missing.filter(entry => !entry.startsWith('cms/collab/room.ts EntryRoom.'))).toEqual([]);
});
