import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { importFromCore, planPaths } from '../src/path-migration.js';

const move = text => {
  const notes = [];
  return { text: importFromCore('src/view.ts', text, note => notes.push(note)), notes };
};

describe('imports from core', () => {
  it('joins the import of core, and keeps types, other names and the layout of a long list', () => {
    expect(move("import { Cossack } from '@cossackframework/core';\nimport { input, type InputOf } from '@cossackframework/core/input';\nimport type { TemplateResult } from '@cossackframework/renderer';\nimport { html as h, render } from '@cossackframework/renderer';\n").text)
      .toBe("import { Cossack, input, type InputOf, type TemplateResult, html as h } from '@cossackframework/core';\nimport { render } from '@cossackframework/renderer';\n");
    expect(move("import {\n  Cossack,\n  Page,\n} from '@cossackframework/core';\nimport { component, html } from '@cossackframework/renderer';\n").text)
      .toBe("import {\n  Cossack,\n  Page,\n  component,\n  html,\n} from '@cossackframework/core';\n");
  });

  it('writes the new path when the file has no import of core', () => {
    expect(move('import { html } from "@cossackframework/renderer";\n').text).toBe('import { html } from "@cossackframework/core";\n');
    expect(move("import { html, render } from '@cossackframework/renderer';\n").text)
      .toBe("import { html } from '@cossackframework/core';\nimport { render } from '@cossackframework/renderer';\n");
    expect(move("export { html } from '@cossackframework/renderer';\n").text).toBe("export { html } from '@cossackframework/core';\n");
    expect(move("import type { Cossack } from '@cossackframework/core';\nimport { html } from '@cossackframework/renderer';\n").text)
      .toBe("import type { Cossack } from '@cossackframework/core';\nimport { html } from '@cossackframework/core';\n");
  });

  it('does not import a name twice', () => {
    expect(move("import { html, type InputOf } from '@cossackframework/core';\nimport { html } from '@cossackframework/renderer';\nimport type { InputOf } from '@cossackframework/core/input';\n").text)
      .toBe("import { html, type InputOf } from '@cossackframework/core';\n");
  });

  it('leaves other imports alone, and names a path that does not exist any more', () => {
    for (const text of ["import { html } from 'lit';\n", "import { renderToString } from '@cossackframework/renderer/server';\n", "import { when } from '@cossackframework/renderer';\n", "import { html from '@cossackframework/renderer';\n"]) {
      expect(move(text)).toEqual({ text, notes: [] });
    }
    expect(move("\nconst { input } = await import('@cossackframework/core/input');\n").notes).toEqual(['src/view.ts:2: @cossackframework/core/input does not exist any more. Import from @cossackframework/core.']);
  });
});

describe('a folder for each page', () => {
  let root;
  afterEach(() => fs.rm(root, { recursive: true, force: true }));
  async function plan(files, installed) {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-pages-'));
    for (const [file, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await fs.writeFile(path.join(root, file), text);
    }
    const { writes, deletes, notes } = await planPaths(root, new Map(), installed);
    return { writes: Object.fromEntries(writes), deletes, notes };
  }
  const page = 'export default class About {}\n';

  it('moves a page and changes its relative paths', async () => {
    const text = [
      "import './about.css';", "import { card } from '../components/card';", "import { shared } from './about/shared';", "import { Contact } from './contact.ts';", "import { own } from '@/own';",
      "export type { Row } from '../rows';", "type Lazy = typeof import('../lazy');", "const later = () => import('./later.js');", "const image = new URL('./about.png?url', import.meta.url);", page,
    ].join('\n');
    const { writes, deletes, notes } = await plan({ 'src/pages/about.ts': text, 'src/pages/contact.ts': page, 'src/pages/later.ts': 'export const later = 1;\n' });
    expect(writes).toEqual({
      'src/pages/contact/index.ts': page,
      'src/pages/about/index.ts': [
        "import '../about.css';", "import { card } from '../../components/card';", "import { shared } from './shared';", "import { Contact } from '../contact/index.ts';", "import { own } from '@/own';",
        "export type { Row } from '../../rows';", "type Lazy = typeof import('../../lazy');", "const later = () => import('../later.js');", "const image = new URL('../about.png?url', import.meta.url);", page,
      ].join('\n'),
    });
    expect(deletes).toEqual(['src/pages/about.ts', 'src/pages/contact.ts']);
    expect(notes).toEqual([]);
  });

  it('changes the files that import a page with its extension', async () => {
    const { writes } = await plan({
      'src/pages/about.ts': page, 'src/pages/index.ts': "import About from './about.ts';\nimport Same from './about';\n" + page,
      'src/routes.ts': "import About from '@/pages/about.ts';\n", 'tests/about.test.ts': "vi.mock('../src/pages/about.js');\nimport About from '../src/pages/about';\n",
    });
    expect(writes['src/pages/index.ts']).toBe("import About from './about/index.ts';\nimport Same from './about';\n" + page);
    expect(writes['src/routes.ts']).toBe("import About from '@/pages/about/index.ts';\n");
    expect(writes['tests/about.test.ts']).toBe("vi.mock('../src/pages/about/index.js');\nimport About from '../src/pages/about';\n");
  });

  it('leaves endpoints, helpers, layouts and folders alone', async () => {
    expect(await plan({
      'src/pages/index.ts': page, 'src/pages/layout.ts': page, 'src/pages/api/users.ts': page, 'src/pages/shared.ts': 'export const shared = 1;\n', 'src/pages/about.test.ts': page,
      'src/pages/feed.xml.ts': "import { defineApi } from '@cossackframework/framework/api';\nexport const GET = defineApi({ handler: ({ c }) => c.text('') });\n",
    })).toEqual({ writes: {}, deletes: [], notes: [] });
  });

  it('asks a person when the move can change the page', async () => {
    const { writes, notes } = await plan({
      'src/pages/about.ts': page, 'src/pages/about/layout.ts': page, 'src/plugins/shop/pages/cart.ts': page, 'src/pages/list.ts': `const files = './files';\n${page}`,
    }, new Set(['shop']));
    expect(Object.keys(writes)).toEqual(['src/pages/list/index.ts']);
    expect(notes).toEqual([
      'Move src/pages/about.ts to src/pages/about/index.ts yourself, because the folder already has layout.ts, which would change the page.',
      'src/plugins/shop/pages/cart.ts is a page of an installed plugin. Install a version of the plugin that has src/plugins/shop/pages/cart/index.ts.',
      "src/pages/list/index.ts:1: Check the path './files'. The file moved one folder down.",
    ]);
  });
});
