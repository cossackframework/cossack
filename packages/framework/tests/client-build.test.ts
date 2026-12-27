// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { clientBuild, renderRoot } from '../src/root';

const manifest = (file: string, css = 'assets/style-1.css') => ({ 'src/client/entry-client.ts': { file, css: [css] } });

beforeEach(() => { vi.resetModules(); document.head.innerHTML = ''; });

it('writes the client build into a production page', () => {
  const page = (files: Record<string, unknown>) => renderRoot({ body: '', initialState: { public: {} }, manifest: files } as never);
  expect(page(manifest('assets/entry-1.js'))).toContain('data-build="assets/entry-1.js,assets/style-1.css" id="cossack-state">');
  expect(page({})).not.toContain('data-build');
  expect(clientBuild(undefined)).toBeUndefined();
});

it('reports a new version once, and only for another known build', async () => {
  const { __isClientOutdated, __reportClientBuild } = await import('@cossackframework/core/internal');
  const listener = vi.fn();
  document.addEventListener('cossack:new-version', listener);
  __reportClientBuild('two');
  expect(__isClientOutdated()).toBe(false);
  document.head.innerHTML = '<script type="application/json" data-build="one" id="cossack-state">{}</script>';
  for (const build of [undefined, null, '', 'one']) __reportClientBuild(build);
  expect(__isClientOutdated()).toBe(false);
  __reportClientBuild('two');
  __reportClientBuild('three');
  expect(__isClientOutdated()).toBe(true);
  expect(listener).toHaveBeenCalledTimes(1);
});
