---
title: 'CMS Themes'
description: 'Build a site theme: templates, helpers, loaders, options, child themes and widget areas.'
---

# CMS Themes

A theme is a [plugin](/docs/cms/plugins.md) with a `theme` field in its manifest. Its templates are functions that turn view data into HTML. The CMS controls the pages, URLs and feeds.

`cossack generate theme my-theme` writes a child theme of the default theme. Add `--standalone` for a full theme without a parent, or `--package` for an npm package.

There are two ways to start:

- A [child theme](#child-themes) changes parts of the default theme and still gets its updates. This is usually the better choice.
- To own a full copy, run `cossack eject cms plugins/default-theme`, then rename the folder and the name in `plugin.json`.

```
src/plugins/my-theme/
├── plugin.json
├── templates/
│   ├── layout.ts        the frame around every page
│   ├── entry.ts         one entry
│   ├── archive.ts       a list of entries
│   └── head.ts          stylesheets, fonts, meta (optional)
├── server.ts            loaders (optional)
└── assets/              logo, cover, stylesheets, fonts
```

Activate it under Appearance → Themes, or with `cms.themes.activate(name, principal)`.

## The manifest

```json
{
  "schemaVersion": 1,
  "name": "my-theme",
  "version": "1.0.0",
  "compatibility": { "@cossackframework/cms": ">=0.9.0" },
  "theme": {
    "label": "My Theme",
    "description": "A clean, readable theme.",
    "locations": { "primary": "Primary menu", "mobile": "Mobile menu", "footer": "Footer menu" },
    "areas": { "footer": "Footer widgets" },
    "options": {
      "accent": { "kind": "enum", "values": ["blue", "rose"], "default": "blue", "label": "Accent color", "choices": { "blue": "Blue", "rose": "Rose" } }
    },
    "presets": {
      "colors": [{ "slug": "primary", "name": "Primary", "value": "#2563eb" }]
    }
  }
}
```

| Field | Use |
| --- | --- |
| `label`, `description` | At most 60 and 300 characters. |
| `locations` | Up to 8 [menu](/docs/cms/menus.md) locations, `name: label`. |
| `areas` | Up to 8 widget areas, `name: label` or `name: { label, blocks }`. See [Areas with defaults](#areas-with-defaults). |
| `options` | Up to 16 settings under Appearance → Customize, of the kinds `string`, `text`, `enum`, `boolean`, `integer` and `number`. Read them from `helpers.options`. |
| `presets` | Values that editors choose for blocks: `colors` (up to 24), `gradients` (12), `fontSizes` (8) and `spacing` (8). Each is `{ slug, name, value }`. |
| `extends` | The parent theme. See [Child themes](#child-themes). |

A theme can also ship [`patterns`](/docs/cms/manifest.md#patterns), [`fieldGroups`](/docs/cms/manifest.md#fieldgroups) and [`collections`](/docs/cms/manifest.md#collections). If it declares collections, blocks, hooks, settings or permissions, an administrator must also grant it under Plugins.

## Templates

Each file in `templates/` has a default export that gets one object:

```ts
import { html, type TemplateResult } from '@cossackframework/renderer';
import type { EntryContext } from '@cossackframework/cms';

export default function entry({ entry, helpers }: EntryContext): TemplateResult {
  return html`<article>
    <h1>${entry.title}</h1>
    ${entry.date ? html`<p>${entry.date}</p>` : null}
    ${entry.image ? html`<img src=${entry.image.url} srcset=${entry.image.srcset} alt=${entry.image.alt}>` : null}
    ${helpers.block(entry.content)}
  </article>`;
}
```

Templates run on the server and in the browser. They must not use the database, the request or random values. Use `__()` for text, and draw content with `helpers.block()` or `helpers.layout()` so that [Live Edit](/docs/cms/site-editing.md) works.

| File | Context | Page |
| --- | --- | --- |
| `layout.ts` (required) | `{ site, content, helpers }` | The frame around every page |
| `entry.ts` (required) | `{ entry, site, helpers }` | One entry |
| `archive.ts` (required) | `{ view, site, helpers }` | A list of entries |
| `home.ts`, `search.ts`, `author.ts` | `{ view, site, helpers }` | The front page, search results, the entries of an author |
| `not-found.ts` | `{ site, helpers }` | 404 |
| `password.ts` | `{ view, site, helpers }` | The password form of a protected entry |
| `members.ts` | `{ view, site, helpers }` | The sign-in prompt of a members-only entry |
| `head.ts` | `{ site, helpers }` | Returns a `HeadValue` with tags for the document head |

You can add narrower templates. The site uses the first one that exists:

| Page | Order |
| --- | --- |
| Entry | The template that the editor chose, `entry-<collection>`, `entry` |
| Front page | `home`, `archive-posts`, `archive` |
| Term | `term-<taxonomy>`, `term`, `archive-<collection>`, `archive` |
| Archive | `archive-<collection>`, `archive` |
| Search, author | `search` or `author`, then `archive` |

Editors can choose any other `entry-*` template for an entry in the sidebar of the editor.

`ui.ts` can also export a `theme` object with the same templates and a `blocks` map that replaces core block renderers. It overrides the files.

## Views

| View | Properties |
| --- | --- |
| `SiteView` | `title`, `tagline`, `logo`, `url`, `homeUrl`, `searchUrl`, `locale`, `languages`, `menus` (by location), `breadcrumbs`. In `layout.ts` and `head.ts` also `blog` (the URL of the posts page), `areas` and `template`. |
| `EntryView` | `id`, `title`, `url`, `collection`, `kind`, `date`, `updated`, `readingTime` (minutes), `authors`, `excerpt`, `summary`, `content`, `image`, `terms`, `fields`, `details`, `template`, `locale`, `comments` (or null), `locked` (`'password'`, `'members'` or null). |
| `ArchiveView` | `kind` (`home`, `archive`, `term`, `search`, `author`), `title`, `description`, `entries`, `paging` (`page`, `pages`, `base`), `collection`, `taxonomy`, `author`, `query`, `loose`. |
| `LockedView` | `entry`, `action` (the address of the form), `error`. |
| `MembersView` | `entry`, `signedIn`, `signIn` (URL), `register` (URL or null). |
| `MediaView` | `url`, `alt`, `width`, `height`, `contentType`, `name`, `size`, `caption`, `focus`, `srcset`, `sizes`, `placeholder`, `priority`. |
| `RenderedBlock` | See [Blocks](/docs/cms/blocks.md#blocks-from-a-theme-or-plugin). |

- `entry.content` has all blocks, rich text and Markdown fields of the entry in one list. To place a field yourself, read it from `entry.fields`: `helpers.block(entry.fields.sections as readonly RenderedBlock[])`.
- In lists, `content` is empty. A locked entry has no excerpt, content or fields.
- In search results, `paging.pages` is only the next page, not the total. Each entry has a `snippet`, a list of `{ text, match }`. `loose` is true if no entry has all the words.
- If `image.priority` is true, load the image with `loading="eager" fetchpriority="high"`.

## Helpers

| Helper | Use |
| --- | --- |
| `options`, `presets` | The values of the theme. `presetStyle(helpers.presets)` from `@cossackframework/cms` turns presets into CSS properties. |
| `data.layout`, `data.page` | The results of the [loaders](#loaders). |
| `asset(path)` | The URL of a file, such as `helpers.asset('assets/theme.css')`. |
| `block(blocks)` | Draws blocks. |
| `layout(blocks, { class })` | Draws blocks with [widths](#widths-and-full-width-sections). |
| `content(parts)` | Draws a rich text field in a block renderer. |
| `menu(source, options)` | A [menu](/docs/cms/menus.md#in-themes). |
| `icon(name, { class, label })` | An [icon](/docs/cms/blocks.md#icons). |
| `logo({ class })` | The [logo](/docs/cms/settings.md#site-icon-app-icon-and-logo), or null. |
| `languages({ style, layout, class })` | The [language switcher](/docs/cms/languages.md#language-switcher). |
| `search({ placeholder, style, class, suggest })` | A search form. `style: 'icon'` shows a button. `suggest: false` turns off suggestions. |
| `breadcrumbs({ class, separator, home })` | Breadcrumbs. `separator` is `chevron` (the default), `slash` or `arrow`. `home: false` leaves out Home. |
| `isActive(url)` | Whether the URL is the current page or a page above it. |

## Areas with defaults

A widget area can have default blocks, for example to build the header from blocks:

```json
"areas": {
  "header": { "label": "Header", "blocks": [
    { "_id": "row", "type": "core/group", "data": { "direction": "row", "justify": "between" }, "children": [
      { "_id": "logo", "type": "core/site-logo", "data": {} },
      { "_id": "menu", "type": "core/navigation", "data": { "location": "primary" } }
    ] }
  ] }
}
```

The layout draws the area with `helpers.block(site.areas.header)`. Editors change it under Appearance → Widgets or with Live Edit. After the first save, the site uses its own blocks, and later changes to your defaults no longer apply to it.

These blocks do the same as the helpers: `core/site-logo`, `core/navigation`, `core/search`, `core/languages` and `core/breadcrumbs`. Text can contain [bindings](/docs/cms/block-references.md), such as `© {{ $site.year }} {{ $site.title }}`.

## Widths and full-width sections

Draw the content with `helpers.layout(entry.content)`. Each block then gets the content width, or the width that the editor chose. Set the widths as CSS properties:

| Property | Use | Default |
| --- | --- | --- |
| `--cms-content` | Text and most blocks | `48rem` |
| `--cms-wide` | Blocks with the width Wide | `72rem` |
| `--cms-narrow` | Groups that are aligned left, center or right | `40rem` |
| `--cms-gutter` | The space at the edges on small screens | `1.5rem` |

For your own markup, such as the title, use the class `cms-measure` or `cms-measure-wide`.

## Backgrounds

Every block can have a background color. Group, Columns, Column and Grid also have Advanced background: a gradient, an image, a video and an overlay color. A plugin block gets it with `supports: { background: true }`.

To restyle backgrounds, use the classes `cms-has-image`, `cms-has-image-element`, `cms-has-overlay`, `cms-has-video` and `cms-gradient-<slug>`.

## Stylesheets and the head

```ts
// templates/head.ts
import type { HeadValue } from '@cossackframework/core';
import type { HeadContext } from '@cossackframework/cms';

export default function head({ helpers }: HeadContext): HeadValue {
  return { links: [{ tag: 'link', attributes: { rel: 'stylesheet', href: helpers.asset('assets/theme.css') } }] };
}
```

The title, description and social tags of the page override yours. You can also use Tailwind classes in templates.

## Markdown pages

Markdown pages in `src/pages/(site)/` or in a plugin's `pages/(site)/` use the layout of the theme. Their content is in `.mdx-content`, which you can style:

```css
/* assets/theme.css */
.mdx-content h2 { font-family: var(--theme-display); }
```

## Loaders

If a template needs more data, export `loaders` from `server.ts`. The key is the name of the template:

```ts
import type { EntryLoaderContext, ThemeLoaders } from '@cossackframework/cms/server';

export const loaders: ThemeLoaders = {
  async 'entry-projects'({ entry, cms, principal }: EntryLoaderContext) {
    const projects = cms.resource('cms/projects');
    const page = await projects.list({ where: { status: 'published' }, limit: 4 }, { principal });
    return { related: page.records.filter(record => record.id !== entry.id).slice(0, 3).map(record => ({ id: record.id, title: record.title })) };
  },
};
```

- The result of the `layout` loader is in `helpers.data.layout`, and the result of the page's loader is in `helpers.data.page`.
- A loader gets the same view as its template (`site`, `entry` or `view`), and also `cms`, `principal`, `signal`, `options`, `locale` and `template`.
- To read a collection that the theme does not ship, list it in [`permissions.resources`](/docs/cms/manifest.md#permissions).
- Return JSON of at most 64 KiB within 1.5 seconds. If a loader fails, the data is `{}`. To change these limits, set `themeDataLimit` and `themeLoaderTimeoutMs` on `createCMS`.

## Child themes

```json
"theme": { "label": "My child theme", "extends": "default-theme" }
```

A child theme gets the templates, loaders, assets, options, menu locations and areas of its parent. Anything with the same name in the child replaces the parent's. A child cannot be the parent of another theme. Its options have their own values and start from the defaults.
