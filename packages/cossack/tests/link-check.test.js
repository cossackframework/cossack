import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { checkLinks } from '../src/link-check.js';

const roots = [];
afterEach(() => Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))));

const page = body => `import { Cossack, Page } from '@cossackframework/core';
@Page() export default class P extends Cossack {
  render() { return html\`${body}\`; }
}`;
async function project(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-links-'));
  roots.push(root);
  for (const [file, text] of Object.entries({ 'package.json': '{}', ...files })) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), text);
  }
  return root;
}

it('reports a link that nothing answers', async () => {
  const root = await project({ 'src/pages/index.ts': page('<a class="x" href="/abuot?from=home">About</a>'), 'src/pages/about/index.ts': page('') });
  expect(await checkLinks(root)).toEqual([{ code: 'COSSACK_LINK_UNKNOWN', severity: 'warning', file: 'src/pages/index.ts', line: 3,
    message: 'No page or public file answers /abuot?from=home.' }]);
});

it('knows pages, parameters, catch-all pages, public files and routes of the entry', async () => {
  const links = ['/', '/about', '/about/#team', '/users/1', '/docs/a/b', '/terms.pdf', '/health', '//cdn.example.com/x', 'https://example.com', '#top', '/users/${this.id}'];
  const root = await project({
    'src/pages/index.ts': page(links.map(link => `<a href="${link}">x</a>`).join('\n')),
    'src/pages/(site)/about/index.ts': page(''), 'src/pages/users/[id]/index.ts': page(''), 'src/pages/docs/[...path]/index.ts': page(''),
    'public/terms.pdf': '', 'src/index.ts': "app.get('/health', c => c.text('ok'));",
  });
  expect(await checkLinks(root)).toEqual([]);
});
