import { expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
// @ts-expect-error JavaScript modules of the CLI, without declarations.
import { checkProjectTemplates, formatTemplateDiagnostic } from '../../cossack/src/template-check.js';

const app = fileURLToPath(new URL('../app', import.meta.url));

it('the served pages and components have no template errors or warnings', () => {
  const { files, diagnostics } = checkProjectTemplates(app, { hints: false });
  expect(files).toBeGreaterThan(50);
  expect(diagnostics.map(formatTemplateDiagnostic)).toEqual([]);
}, 300_000);

