import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { docsCommand } from '../src/commands/docs.js';
import { explainCommand } from '../src/commands/explain.js';
import { explainCode, readPage, readPages, searchPages } from '../src/docs-library.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const application = path.join(root, 'packages/cms/app');

async function json(run) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try { const code = await run(); return { code, ...JSON.parse(log.mock.calls.at(-1)[0]) }; } finally { log.mockRestore(); }
}

describe('documentation', () => {
  it('reads a page, a section and a package guide', async () => {
    expect((await readPage(undefined, 'forms')).markdown).toContain('createForm()');
    expect(await readPage(undefined, '/docs/forms.md')).toEqual(await readPage(undefined, 'forms'));
    expect((await readPage(undefined, 'cms')).page).toBe('cms/index');
    const section = await readPage(undefined, 'testing#pages');
    expect(section.markdown).toMatch(/^## Pages/);
    expect(section.markdown).not.toContain('## Sign in');
    expect((await readPage(application, 'ui/typed-tabs')).markdown).toContain('```ts');
  });

  it('names similar pages and the sections of a page for a wrong name', async () => {
    await expect(readPage(undefined, 'form-validation')).rejects.toThrow(/Similar pages: .*forms/);
    await expect(readPage(undefined, 'forms#nope')).rejects.toThrow(/has no section 'nope'\. Sections: /);
  });

  it.each([
    ['upload a file', /^(storage|rpc)/], ['redirect after saving', /^(http|navigation|rpc|core|prevent|forms)/], ['cron schedule', /^schedules/],
    ['test a page', /^(testing|core\/application-tests)/], ['sign in with passkeys', /^(authentication|auth)/], ['loading state of a button', /^(loading|ui)/],
    ['cms theme template', /^cms/], ['rate limit login', /^(rate-limiting|auth)/], ['validate form input', /^(forms|core|input|validation)/],
  ])('finds the page for %j', async (query, page) => {
    expect(searchPages(await readPages(application), query).slice(0, 3).map(item => item.page)).toContainEqual(expect.stringMatching(page));
  });

  it('keeps every answer small enough for an agent', async () => {
    const run = (args, flags = {}) => json(() => docsCommand(args, { cwd: application, flags: { json: true, ...flags } }));
    const ui = { package: '@cossackframework/ui' };
    for (const [result, limit] of [
      [await run([]), 60_000], [await run(['search', 'upload', 'a', 'file']), 8_000], [await run([], ui), 12_000],
      [await run([], { ...ui, symbols: true }), 24_000], [await run([], { ...ui, symbols: true, symbol: 'Button' }), 8_000],
    ]) { expect(result.ok).toBe(true); expect(JSON.stringify(result).length).toBeLessThan(limit); }
    const { data } = await run([], { ...ui, symbols: true, symbol: 'Button' });
    expect(data.package.declarations[0].props.map(prop => prop.name)).toEqual(['block', 'size', 'variant']);
  }, 60_000);
});

describe('error codes', () => {
  it('explains a code with its message, fix and page', async () => {
    const explained = await explainCode(undefined, 'handler_undecorated');
    expect(explained).toMatchObject({ code: 'COSSACK_HANDLER_UNDECORATED', help: expect.stringContaining('@Client()') });
    expect(explained.docs[0].read).toMatch(/^cossack docs \S+/);
    await expect(explainCode(undefined, 'COSSACK_ROUTE_UNKNWN')).rejects.toThrow(/Similar codes: .*COSSACK_ROUTE_UNKNOWN/);
    await expect(explainCode(undefined, 'TS2322')).rejects.toThrow('TypeScript');
  });

  it('works outside a project', async () => {
    const result = await json(() => explainCommand(['COSSACK_ROUTE_UNKNOWN'], { cwd: '/', flags: { json: true } }));
    expect(result).toMatchObject({ code: 0, ok: true, data: { code: 'COSSACK_ROUTE_UNKNOWN' } });
  });

  it('links only to pages and sections that exist', async () => {
    const codes = JSON.parse(await fs.readFile(path.join(root, 'packages/cossack/error-codes.json'), 'utf8'));
    const targets = new Set(Object.values(codes).flatMap(entry => entry.docs ?? []));
    expect(targets.size).toBeGreaterThan(20);
    for (const target of targets) await readPage(undefined, target);
  });
});
