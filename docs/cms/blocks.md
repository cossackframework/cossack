---
title: 'CMS Blocks'
description: 'The core blocks, patterns, icons, and how a theme or plugin adds blocks.'
---

# CMS Blocks

Content is a tree of blocks. Each block is `{ _id, type, data }`, and a container also has `children`. Entries, widget areas and patterns all hold blocks. The active theme draws them with `helpers.block()`.

## The core library

| Category | Blocks |
| --- | --- |
| Text | Rich text, Paragraph (Markdown), Heading, Quote, List, Table, Code, Icon list, Notice, Table of contents, Quick answer, Questions and answers, Steps, Claim with source, Definition |
| Media | Image, Gallery, Carousel, Before and after, Video, Audio, File |
| Design | Group, Columns, Grid, Tabs, Accordion, Card, Button, Divider, Spacer, Pattern |
| Widgets | Latest entries, Form, Testimonial, Stat, Pricing plan, Social links, Share buttons, Countdown, Breadcrumbs, Site logo, Navigation, Search, Language switcher |
| Embeds | Embed (YouTube, Vimeo, X, Instagram, TikTok, Spotify, SoundCloud, CodePen, Figma, Loom), Map, Custom HTML |
| Data | Custom fields: values for themes and the API. The page shows nothing. |

One field holds at most 200 blocks, nested up to 8 levels.

There is no hero or call-to-action block. Use a full-width Group with a height, a background and centered blocks, and save it as a pattern.

In a Heading, the words between `*asterisks*` get the accent color.

Every block has a Style tab for colors, spacing, font size and alignment. The Advanced settings hold an HTML ID, class names, visibility by width, and an option that stops search engines from quoting the block. See also [Backgrounds](/docs/cms/themes.md#backgrounds) and [Widths](/docs/cms/themes.md#widths-and-full-width-sections).

## Patterns

A pattern is a saved list of blocks in the `patterns` collection.

- A synced pattern (the default) is one block, `core/pattern`. When you edit the pattern, every page that uses it changes.
- An unsynced pattern is inserted as a copy.
- *Starting layout for* offers the pattern for new entries of the chosen collections.

A pattern inside another pattern does not render. Themes and plugins ship patterns in [the manifest](/docs/cms/manifest.md#patterns).

## Icons

You can use every Solar icon in a field that you declare with `field.icon()`. The site's icon style is under Settings → Interface.

Draw an icon in a template or a block renderer:

```ts
helpers.icon('user-id', { class: 'size-4', label: 'Member' })
```

The icon uses `currentColor`. The default class is `size-5`. Without a `label`, screen readers skip the icon. The result is null for an unknown name. `ICON_CATEGORIES` in `@cossackframework/cms` lists all names.

For brand icons, such as GitHub or Bluesky, declare a URL field with `brand: true`. The server finds the network from the URL and puts its icon in `block.icons[url]`.

## Blocks from a theme or plugin

Declare the block in [the manifest](/docs/cms/manifest.md#blocks):

```json
"blocks": [{
  "name": "acme/team-member", "label": "Team member", "icon": "user-id", "category": "widgets",
  "keywords": ["staff", "people"],
  "fields": {
    "name": { "kind": "string", "required": true, "max": 120, "label": "Name" },
    "photo": { "kind": "string", "max": 80, "media": true, "label": "Photo" },
    "bio": { "kind": "text", "format": "markdown", "max": 2000, "label": "Bio" },
    "profile": { "kind": "string", "max": 2048, "brand": true, "label": "Profile URL" },
    "badge": { "kind": "string", "max": 60, "icon": true, "label": "Badge icon" }
  }
}]
```

Export its component from `ui.ts`. The key is the part of the name after the slash:

```ts
import { Component, Cossack } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import type { RenderedBlock, ThemeHelpers } from '@cossackframework/cms';

@Component()
export class TeamMember extends Cossack {
  declare props: { block: RenderedBlock; helpers: ThemeHelpers };
  render() {
    const { block, helpers } = this.props;
    const photo = block.media[String(block.data.photo ?? '')];
    const profile = String(block.data.profile ?? '');
    const brand = block.icons?.[profile];
    return html`<div class="rounded-lg border border-border p-4">
      ${photo ? html`<img src=${photo.url} srcset=${photo.srcset} alt=${photo.alt} class="size-20 rounded-full object-cover">` : null}
      <h3>${String(block.data.name ?? '')} ${helpers.icon(String(block.data.badge ?? ''), { class: 'size-4' })}</h3>
      <div class="cms-prose text-sm">${html([block.html.bio ?? ''] as unknown as TemplateStringsArray)}</div>
      ${brand ? html`<a href=${profile} rel="me"><svg viewBox="0 0 24 24" class="size-5" fill="currentColor"><path d=${brand.path}></path></svg></a>` : null}
    </div>`;
  }
}

export const blocks = { 'team-member': TeamMember };
```

What the component gets in `block`:

| Property | Value |
| --- | --- |
| `data` | The stored values. |
| `html` | Markdown fields as HTML. |
| `content` | Rich text fields. Draw them with `helpers.content()`. |
| `media` | Files by ID, with `url`, `srcset`, `alt` and sizes. |
| `icons` | Brand icons by URL. |
| `children` | Child blocks. Draw them with `helpers.block(child)`. |

- For repeated items, use child blocks. Set `children: { allowed: ['acme/item'] }` on the container and `parent: ['acme/list']` on the item.
- The component hydrates in the browser. Use `@Client()` methods, `ref` or `onMount()` for scripts.
- Tailwind classes in `ui.ts` are built with the application. For your own stylesheet, see [`head` in `ui.ts`](/docs/cms/plugins.md#uits).
- To replace a core block, a theme sets the `blocks` map in the `theme` export of its `ui.ts`.

To test a block, use `manifestProblems` and `validateBlocks` from `@cossackframework/cms`. See [Testing a plugin](/docs/cms/plugins.md#testing-a-plugin).
