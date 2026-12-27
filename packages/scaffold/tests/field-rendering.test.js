import { expect, it } from 'vitest';
import { transformSync } from 'esbuild';
import { renderRecipe, resolveRecipe } from '../src/index.js';
import { Cossack, createForm } from '../../core/dist/index.js';
import { input } from '../../core/dist/input.js';
import { html, component, renderToString } from '../../renderer/dist/index.js';
import { Field, Input, PasswordInput, Alert, Button } from '../../ui/dist/index.js';

it('renders generated login labels and validation descriptions onto the actual inputs', async () => {
  const files = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'auth' }), { servedFiles: true });
  const source = files.get('src/pages/auth/login/index.ts').content.toString();
  const start = source.lastIndexOf('    render() {');
  expect(start).toBeGreaterThan(0);
  const method = source.slice(start, source.lastIndexOf('}'));
  const { code } = transformSync(`const page = { ${method} };`, { loader: 'ts', target: 'es2022' });
  const page = new Function('html', 'component', 'Field', 'Input', 'PasswordInput', 'Alert', 'Button', '__', code + '\nreturn page;')(
    html, component, Field, Input, PasswordInput, Alert, Button, value => value,
  );
  const owner = new Cossack();
  const form = createForm(owner, input.object({ email: input.string(), password: input.string() }), { id: 'login', values: { email: 'person@example.com', password: '' }, action: () => {} });
  const link = createForm(owner, input.object({ email: input.string() }), { id: 'link', values: { email: '' }, action: () => {} });
  Object.assign(page, { form, link, error: '', oauth: [], credentials: true });
  form.setError('email', 'Invalid email'); form.setError('password', 'Password is required');
  const output = renderToString(page.render());
  for (const id of ['login-email', 'login-password']) {
    expect(output).toContain(`for="${id}"`);
    const control = output.match(new RegExp(`<input\\b[^>]*id="${id}"[^>]*>`))?.[0];
    expect(control).toBeDefined();
    expect(control).toContain(`aria-describedby="${id}-error"`);
    expect(control).toContain('aria-invalid="true"');
    expect(output).toContain(`id="${id}-error"`);
  }
  form.clearErrors();
  const cleared = renderToString(page.render());
  expect(cleared).not.toContain('aria-describedby');
  expect(cleared).not.toContain('aria-invalid="true"');
});
