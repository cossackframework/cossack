import { toPascal, toTitle } from './names.js';

const json = value => `${JSON.stringify(value, null, 2)}\n`;

const logo = title => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#2563eb"/><text x="32" y="42" text-anchor="middle" font-family="system-ui, sans-serif" font-size="28" font-weight="700" fill="#fff">${title[0]}</text></svg>\n`;

const manifest = (name, description, compatibility, rest) => json({
  schemaVersion: 1, name, version: '0.1.0', description,
  compatibility: { '@cossackframework/cms': compatibility }, ...rest,
});

/** The files of a plugin, by path in its folder. The key `manifest` is plugin.json, or cossack-plugin.json in a package. */
export function pluginFiles({ name, compatibility }) {
  const title = toTitle(name);
  const record = `${name}/items`;
  return {
    manifest: manifest(name, `${title}: records of its own, a dashboard page and a block.`, compatibility, {
      logo: 'assets/logo.svg',
      resources: [{
        name: 'items', label: title, titleField: 'title', ownership: true,
        fields: {
          title: { kind: 'string', required: true, max: 120, search: true, label: 'Title' },
          done: { kind: 'boolean', default: false, index: true, label: 'Done' },
        },
        access: {
          read: 'authenticated', create: 'authenticated',
          update: { any: ['owner', { permission: `${record}:update` }] },
          delete: { any: ['owner', { permission: `${record}:delete` }] },
        },
      }],
      blocks: [{
        name: `${name}/notice`, label: `${title} notice`, icon: 'lightbulb', category: 'design',
        fields: { text: { kind: 'text', required: true, max: 500, label: 'Text' } },
      }],
      hooks: [{ point: 'cms.resource.before-write', version: 1 }],
      ui: { slots: { 'dashboard.nav': [{ label: title, href: `/dashboard/${name}`, icon: 'lightbulb' }] } },
    }),
    'server.ts': `import { beforeWrite } from '@cossackframework/cms';
import type { PluginContext } from '@cossackframework/cms/server';

export function register(context: PluginContext) {
  context.hooks.addFilter(beforeWrite, (draft, { input }) =>
    input.resource === '${record}' && typeof draft.title === 'string'
      ? { ...draft, title: draft.title.trim() }
      : draft);
}
`,
    'ui.ts': `import { Component, Cossack } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Component()
export class Notice extends Cossack<{ block: { data: { text?: string } } }> {
  render() {
    return html\`<aside class="rounded-lg border border-border bg-muted p-4">\${this.props.block.data.text ?? ''}</aside>\`;
  }
}

export const blocks = { notice: Notice };
`,
    [`pages/dashboard/${name}/index.ts`]: `import { Cossack, Page, Server, State } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { component, html, repeat } from '@cossackframework/renderer';
import { Button, Input } from '@cossackframework/ui';
import { pageHeader } from '@cossackframework/ui/blocks';

interface Item { id: string; rev: number; title: string; done: boolean }

@Page({ transport: 'http' })
export default class ${toPascal(name)}Page extends Cossack {
  @State() items: Item[] = [];

  head() {
    return { title: ${JSON.stringify(title)} };
  }

  async init() {
    await this.load();
  }

  private store() {
    return this.c.get('cms').plugins.for('${name}').resource('${record}');
  }

  @Server()
  async load() {
    const page = await this.store().list({ order: { field: 'createdAt', direction: 'desc' }, limit: 50 }, { principal: this.c.get('principal') });
    this.items = page.records.map(item => ({ id: item.id, rev: item.rev, title: String(item.title), done: item.done === true }));
  }

  @Server({ input: input.string({ required: true, maxLength: 200 }) })
  async add(title: string) {
    await this.store().create({ title }, { principal: this.c.get('principal') });
    await this.load();
  }

  @Server({ input: input.args(input.string(), input.number({ integer: true }), input.boolean()) })
  async setDone(id: string, rev: number, done: boolean) {
    await this.store().update(id, { done }, { principal: this.c.get('principal'), expectedRevision: rev });
    await this.load();
  }

  render() {
    const submit = async (event: SubmitEvent) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      await this.add(String(new FormData(form).get('title')));
      form.reset();
    };
    return html\`<div class="space-y-6">
      \${pageHeader(${JSON.stringify(title)})}
      <form class="flex gap-2" @submit=\${submit}>
        \${component(Input, { name: 'title', required: true, maxlength: 120, 'aria-label': 'Title' })}
        \${component(Button, { type: 'submit' }, 'Add')}
      </form>
      <ul class="divide-y divide-border">\${repeat(this.items, item => item.id, item => html\`<li class="py-3"><label class="flex items-center gap-3">
        <input type="checkbox" .checked=\${item.done} @change=\${(event: Event) => this.setDone(item.id, item.rev, (event.target as HTMLInputElement).checked)}>
        \${item.title}
      </label></li>\`)}</ul>
    </div>\`;
  }
}
`,
    'assets/logo.svg': logo(title),
  };
}

const headTemplate = `import type { HeadValue } from '@cossackframework/core';
import type { HeadContext } from '@cossackframework/cms';

export default function head({ helpers }: HeadContext): HeadValue {
  return { links: [{ tag: 'link', attributes: { rel: 'stylesheet', href: helpers.asset('assets/theme.css') } }] };
}
`;

const entryTemplate = `import { html, type TemplateResult } from '@cossackframework/renderer';
import type { EntryContext } from '@cossackframework/cms';

export default function entry({ entry, helpers }: EntryContext): TemplateResult {
  return html\`<article class="space-y-6">
    <header class="cms-measure space-y-2">
      <h1 class="text-4xl font-bold">\${entry.title}</h1>
      \${entry.date ? html\`<p class="text-sm text-muted-foreground">\${entry.date}</p>\` : null}
    </header>
    \${entry.image ? html\`<img class="cms-measure rounded-xl" src=\${entry.image.url} srcset=\${entry.image.srcset} alt=\${entry.image.alt}>\` : null}
    \${helpers.layout(entry.content)}
  </article>\`;
}
`;

/** The files of a theme. With \`parent\`, it is a child theme and has only the parts that differ. */
export function themeFiles({ name, compatibility, parent }) {
  const title = toTitle(name);
  const files = {
    manifest: manifest(name, `The ${title} theme.`, compatibility, {
      logo: 'assets/logo.svg',
      theme: parent ? { label: title, extends: parent } : {
        label: title,
        locations: { primary: 'Primary menu', footer: 'Footer menu' },
        areas: { footer: 'Footer widgets' },
        presets: { colors: [{ slug: 'primary', name: 'Primary', value: '#2563eb' }] },
      },
    }),
    'templates/head.ts': headTemplate,
    'templates/entry.ts': entryTemplate,
    'assets/theme.css': `[data-theme] {\n  --cms-content: 44rem;\n}\n`,
    'assets/logo.svg': logo(title),
  };
  if (parent) return files;
  files['templates/layout.ts'] = `import { html, type TemplateResult } from '@cossackframework/renderer';
import { presetStyle, type LayoutContext } from '@cossackframework/cms';

export default function layout({ site, content, helpers }: LayoutContext): TemplateResult {
  return html\`<div class="flex min-h-screen flex-col bg-background text-foreground" style=\${presetStyle(helpers.presets)} data-theme="${name}">
    <a href="#content" class="sr-only focus:not-sr-only">\${__('Skip to content')}</a>
    <header class="border-b border-border py-4"><div class="cms-measure-wide flex items-center justify-between gap-6">
      <a href=\${site.homeUrl} class="font-semibold">\${helpers.logo() ?? site.title}</a>
      \${helpers.menu('primary')}
    </div></header>
    <main id="content" class="flex-1 py-10">\${content}</main>
    <footer class="border-t border-border py-6 text-sm text-muted-foreground"><div class="cms-measure-wide space-y-4">
      \${helpers.block(site.areas.footer ?? [])}
      \${helpers.menu('footer')}
    </div></footer>
  </div>\`;
}
`;
  files['templates/archive.ts'] = `import { html, type TemplateResult } from '@cossackframework/renderer';
import type { ArchiveContext } from '@cossackframework/cms';

export default function archive({ view }: ArchiveContext): TemplateResult {
  const { page, pages, base } = view.paging;
  const href = (target: number) => target > 1 ? \`\${base}\${base.includes('?') ? '&' : '?'}page=\${target}\` : base;
  return html\`<div class="cms-measure space-y-8">
    <h1 class="text-3xl font-bold">\${view.title}</h1>
    \${view.entries.length ? view.entries.map(entry => html\`<article>
      <h2 class="text-xl font-semibold"><a href=\${entry.url ?? '#'}>\${entry.title}</a></h2>
      \${entry.excerpt ? html\`<p class="text-muted-foreground">\${entry.excerpt}</p>\` : null}
    </article>\`) : html\`<p>\${__('Nothing here yet.')}</p>\`}
    \${pages > 1 ? html\`<nav class="flex justify-between" aria-label=\${__('Pages')}>
      \${page > 1 ? html\`<a rel="prev" href=\${href(page - 1)}>\${__('Newer')}</a>\` : html\`<span></span>\`}
      \${page < pages ? html\`<a rel="next" href=\${href(page + 1)}>\${__('Older')}</a>\` : null}
    </nav>\` : null}
  </div>\`;
}
`;
  return files;
}

/** The files of an npm package around the files of a plugin or theme. */
export function pluginPackage(files, { name, theme }) {
  const { manifest: content, ...source } = files;
  return {
    'package.json': json({
      name, version: '0.1.0', description: JSON.parse(content).description, type: 'module',
      keywords: ['cossack-plugin', ...(theme ? ['cossack-theme'] : [])],
      license: 'MIT',
      cossack: { plugin: 'cossack-plugin.json' },
      files: ['plugin', 'cossack-plugin.json'],
    }),
    'cossack-plugin.json': content,
    'README.md': `# ${toTitle(name)}\n\n\`\`\`bash\ncossack add plugin ${name}\npnpm install\n\`\`\`\n\nThen ${theme ? 'activate it under Appearance → Themes' : 'grant it under Plugins'} in the dashboard.\n`,
    ...Object.fromEntries(Object.entries(source).map(([file, text]) => [`plugin/${file}`, text])),
  };
}

export function pluginFolder(files) {
  const { manifest: content, ...source } = files;
  return { 'plugin.json': content, ...source };
}
