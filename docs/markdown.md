---
title: "Markdown Pages"
description: "Create pages from Markdown and MDX files with frontmatter metadata."
---

# Markdown Pages

With `cossack add markdown`, every `.md` and `.mdx` file in `src/pages` is a page. Its route follows the same rules as a TypeScript page.

```markdown
---
title: "Documentation"
description: "Learn how to use Cossack"
date: "2026-10-05"
---

# Welcome

Cossack is fast!
```

The processor supports GitHub-flavored Markdown with footnotes, a table of contents below a `Contents` heading, heading IDs and highlighted code.

Raw HTML in the file is not sanitized. Do not render Markdown from untrusted users with this processor. Close every HTML tag: an open tag also wraps the page content after the file.

## Frontmatter

| Field | Value | Use |
| --- | --- | --- |
| `title`, `description`, `image` | String | Tags in the [head](./header.md) |
| `author` | String | Byline |
| `date` | `"YYYY-MM-DD"`, in quotes | Byline |
| `locale` | Language tag, such as `fr` or `fr-CA` | Language of the page. It needs a [catalog](./localization.md) |
| `canonical` | URL or path from the root | Canonical link. Default: the route of the page |
| `aliases` | Array of paths | More static files with the same content and canonical link |
| `ssg` | Boolean | Builds the page as a static file. Default: `true` |
| `hydrate` | Boolean | `false` sends the page [without JavaScript](./hydration.md#pages-without-javascript). Default: `true` |

An unknown field or a wrong value stops the build, and the error names the file and the line. An alias must be a plain path without parameters or a query, and it needs `ssg`.

To translate a page, write one file per language, such as `src/pages/en/guide.md` and `src/pages/fr/guide.md`, each with its own `locale`.

## Layouts and styles

The `layout.ts` files above the file wrap the page, as for other pages. The content is inside `<div class="mdx-content">`, so style that class.

Pages of a plugin, and pages below a layout with `@Page({ ssg: false })`, are not built as static files. See [Pages that render per request](./static-site-generation.md#pages-that-render-per-request).

## Highlighted lines

Mark lines with a range after the language, such as ` ```ts {1,3-5} `. You can also use the comments `// highlight-next-line`, or `// highlight-start` and `// highlight-end`.

## Your own fields

Add a validator for each new field and give the processor to the Vite preset:

```ts
// vite.config.ts
import { cossackApp } from 'cossack/vite';
import { createMarkdownProcessor } from '@cossackframework/framework/markdown-processor';

type GuideMetadata = { readingMinutes: number };

export default cossackApp({
  markdownProcessor: createMarkdownProcessor<GuideMetadata>({
    extensions: {
      readingMinutes: (value): value is number => typeof value === 'number' && value > 0,
    },
  }),
});
```

The metadata is in the static `markdownFrontmatter` property of the page class. Its type is `MarkdownFrontmatter<GuideMetadata>`, from the same import.

## Your own processor

`markdownProcessor` can be any async function `(source, filename?) => Promise<{ html, frontmatter }>`. Call `validateMarkdownFrontmatter` in it to keep the checks. If it has its own fields, also set its `frontmatterExtensions` property to the validators.

`highlightCode(code, info)` from `@cossackframework/framework/markdown-processor` returns the HTML of a code block with its highlighted lines. `info` is the text after the opening fence, such as `ts {1,3-5}`.
