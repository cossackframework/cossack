---
title: 'Metadata Management (Head)'
description: 'Set the title, meta tags, links and scripts of a page with the head method.'
---

# Metadata Management (Head)

A page, a layout or the App sets tags in the document `<head>` with the `head()` method:

```typescript
public head(context: HeadContext): HeadValue {
    return {
        title: 'My Page Title',
        description: 'Page description',
        links: [{ tag: 'link', attributes: { rel: 'canonical', href: 'https://example.com/page' } }],
    };
}
```

`head()` runs during server rendering, in static generation, and in the browser after navigation or a state change. It is synchronous, so do not call server methods in it.

A tag that is the same after a navigation or a state change stays in the document, so its script runs once and its stylesheet does not load again. Stylesheets and `<style>` tags come after the CSS of the application.

## `HeadValue`

All fields are optional.

| Field | Result |
| :--- | :--- |
| `title` | The document title |
| `description` | `<meta name="description">` and `og:description` |
| `image` | `og:image` and `twitter:image` |
| `meta`, `links`, `scripts` | Tags of that kind |
| `tags` | Other tags, such as `<style>` and `<base>` |

A tag is `{ tag, attributes?, children? }`.

## Merging

Cossack merges from the inside out: the page, then its layouts, then the App. `context` holds the values so far, with the same fields as `HeadValue`.

- `title`: the outer value wins. Read `context.title` to build on the title of the page.
- `description` and `image`: set them at one level only. A second level adds more tags and does not remove the first ones.
- `meta`, `links`, `scripts`, `tags`: all levels are kept.

```typescript
// src/App.ts
public head(context: HeadContext): HeadValue {
    return {
        title: `My App - ${context.title || 'Welcome'}`,
        links: [
            { tag: 'link', attributes: { rel: 'preconnect', href: 'https://fonts.googleapis.com' } },
        ],
    };
}
```
