import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { planUpgradeDependencies } from '../src/upgrade-dependencies.js';

let root;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-upgrade-dependencies-')); });
afterEach(() => fs.rm(root, { recursive: true, force: true }));

const prior = { dependencies: { '@cossackframework/core': '^0.9.8' }, devDependencies: { '@cloudflare/vite-plugin': '^1.48.0', wrangler: '^4.115.0' } };
const desired = { dependencies: { '@cossackframework/core': '^1.0.0' }, devDependencies: { '@cloudflare/vite-plugin': '^2.2.3', cf: '^1.3.0' } };
const plan = (project, { scripts = {}, resolveVersion = async (_name, version) => version, wanted = desired, before = prior } = {}) =>
  planUpgradeDependencies(root, project, wanted, before, { version: '1.0.0', scripts, resolveVersion });

describe('Cossack packages that the project added', () => {
  it('move to the release and keep the form of their range', async () => {
    const { next, updates, preserved } = await plan({ dependencies: { ...prior.dependencies, '@cossackframework/auth': '^0.9.8', '@cossackframework/ui': '0.9.8', other: '^1.0.0' },
      devDependencies: { ...prior.devDependencies, '@cossackframework/typescript-plugin': '~0.9.8' } });
    expect(next.dependencies).toEqual({ '@cossackframework/core': '^1.0.0', '@cossackframework/auth': '^1.0.0', '@cossackframework/ui': '1.0.0', other: '^1.0.0' });
    expect(next.devDependencies['@cossackframework/typescript-plugin']).toBe('~1.0.0');
    expect(updates).toContainEqual({ name: '@cossackframework/ui', section: 'dependencies', from: '0.9.8', to: '1.0.0', changed: true });
    expect(preserved.map(item => item.name)).toEqual(['other']);
  });

  it('take the range of the template when the release now has the package', async () => {
    const wanted = { ...desired, dependencies: { ...desired.dependencies, '@cossackframework/solar-icons': '0.8.0' } };
    const { next } = await plan({ dependencies: { ...prior.dependencies, '@cossackframework/solar-icons': '^0.7.0' } }, { wanted });
    expect(next.dependencies['@cossackframework/solar-icons']).toBe('0.8.0');
  });

  it('stay when the release does not have them or their range is not a version', async () => {
    const resolveVersion = vi.fn(async () => null);
    const added = { '@cossackframework/solar-icons': '^0.8.0', '@cossackframework/auth': 'workspace:*' };
    const { next, preserved } = await plan({ dependencies: { ...prior.dependencies, ...added } }, { resolveVersion });
    expect(next.dependencies).toMatchObject(added);
    expect(preserved).toEqual(expect.arrayContaining(Object.keys(added).map(name => ({ name, reason: 'user-owned', sections: ['dependencies'] }))));
    expect(resolveVersion.mock.calls).toEqual([['@cossackframework/solar-icons', '1.0.0']]);
  });
});

describe('Cossack packages of the template', () => {
  const both = (range, cms) => ({ ...range, dependencies: { ...range.dependencies, '@cossackframework/cms': cms } });
  const withCms = range => plan(both(prior, range), { wanted: both(desired, '^1.0.0'), before: both(prior, '^0.9.8') });

  it.each([['0.9.8', '1.0.0'], ['~0.9.8', '~1.0.0'], ['^0.9.8', '^1.0.0'], ['0.9.2', '1.0.0']])('move from %s to %s', async (range, expected) => {
    const { next, conflicts } = await withCms(range);
    expect(next.dependencies['@cossackframework/cms']).toBe(expected);
    expect(conflicts).toEqual([]);
  });

  it.each(['1.0.1', 'workspace:*', 'file:../cms'])('stay at %s', async range => {
    const { next, conflicts } = await withCms(range);
    expect(next.dependencies['@cossackframework/cms']).toBe(range);
    expect(conflicts).toContainEqual({ name: '@cossackframework/cms', reason: 'locally-modified', resolution: 'preserve' });
  });
});

describe('the Cloudflare Vite plugin', () => {
  const withPlugin = range => ({ devDependencies: { ...prior.devDependencies, '@cloudflare/vite-plugin': range } });

  it.each(['^1.69.1', '1.69.1', '~1.69.1'])('moves from %s to the major version that the release needs', async range => {
    const { next, conflicts } = await plan(withPlugin(range));
    expect(next.devDependencies['@cloudflare/vite-plugin']).toBe('^2.2.3');
    expect(conflicts.map(item => item.name)).not.toContain('@cloudflare/vite-plugin');
  });

  it.each(['^2.4.0', '^3.0.0', 'file:../plugin'])('keeps %s', async range => {
    const { next, conflicts } = await plan(withPlugin(range));
    expect(next.devDependencies['@cloudflare/vite-plugin']).toBe(range);
    expect(conflicts).toContainEqual({ name: '@cloudflare/vite-plugin', reason: 'locally-modified', resolution: 'preserve' });
  });
});

describe('Hono', () => {
  const withRange = (base, hono) => ({ ...base, dependencies: { ...base.dependencies, hono } });
  const withHono = range => plan(withRange(prior, range), { wanted: withRange(desired, '^5.0.5'), before: withRange(prior, '^4.13.25') });

  it.each(['^4.13.26', '4.6.0', '~4.13.0', '>=4'])('moves from %s to the major version that the release needs', async range => {
    const { next, conflicts } = await withHono(range);
    expect(next.dependencies.hono).toBe('^5.0.5');
    expect(conflicts.map(item => item.name)).not.toContain('hono');
  });

  it.each(['^5.1.0', '5.0.5', '^6.0.0', 'file:../hono'])('keeps %s', async range => {
    const { next, conflicts } = await withHono(range);
    expect(next.dependencies.hono).toBe(range);
    expect(conflicts).toContainEqual({ name: 'hono', reason: 'locally-modified', resolution: 'preserve' });
  });
});

describe('a package that the release no longer needs', () => {
  const run = script => plan(prior, { scripts: { custom: script } });

  it.each(['wrangler deploy --config wrangler.static.jsonc', 'vite build && pnpm exec wrangler deploy', 'node node_modules/.bin/wrangler tail'])('stays for the script "%s"', async script => {
    const { next, removals, preserved } = await run(script);
    expect(next.devDependencies).toMatchObject({ wrangler: '^4.115.0', cf: '^1.3.0' });
    expect(removals).toEqual([]);
    expect(preserved).toContainEqual({ name: 'wrangler', reason: 'used-by-script', sections: ['devDependencies'], scripts: ['custom'] });
  });

  it.each(['vite build', 'cat wrangler.jsonc', 'node scripts/wrangler-check.js'])('goes when only "%s" is left', async script => {
    expect((await run(script)).next.devDependencies).not.toHaveProperty('wrangler');
  });

  it('is found by the command names of the installed package', async () => {
    await fs.mkdir(path.join(root, 'node_modules/wrangler'), { recursive: true });
    await fs.writeFile(path.join(root, 'node_modules/wrangler/package.json'), JSON.stringify({ bin: { wrangler: 'a.js', wrangler2: 'a.js' } }));
    expect((await run('wrangler2 deploy')).next.devDependencies).toHaveProperty('wrangler');
  });
});

describe('Tailwind, which the template no longer has', () => {
  const before = { ...prior, devDependencies: { ...prior.devDependencies, tailwindcss: '^4.3.3', '@tailwindcss/vite': '^4.3.3' } };
  const run = async style => {
    await fs.mkdir(path.join(root, 'src'), { recursive: true });
    await fs.writeFile(path.join(root, 'src/style.css'), style);
    return plan(before, { before });
  };

  it.each(['@import "tailwindcss";\n', "@import 'tailwindcss/index.css' source(none);"])('stays when the stylesheet has %s', async style => {
    const { next, preserved } = await run(style);
    expect(next.devDependencies).toMatchObject({ tailwindcss: '^4.3.3', '@tailwindcss/vite': '^4.3.3' });
    expect(preserved).toContainEqual({ name: 'tailwindcss', reason: 'used-by-style', sections: ['devDependencies'] });
  });

  it('goes when the stylesheet does not import it', async () => {
    const { next } = await run('/* Application styles */\n');
    expect(Object.keys(next.devDependencies)).toEqual(['@cloudflare/vite-plugin', 'cf']);
  });
});
