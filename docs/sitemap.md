---
title: "Sitemap Generation"
description: "The build writes sitemap.xml for the pages that SSG renders."
---

# Sitemap Generation

Every [SSG](./static-site-generation.md) build writes `sitemap.xml` with the pages that it rendered, in the root of the client files:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://example.com/about</loc>
    <lastmod>2026-03-23</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.5</priority>
  </url>
</urlset>
```

`/api` routes and paths that end with `/404` or `/error` are left out. A page with a canonical URL is listed under that URL. The home page has priority 1.

## Base URL

The first match wins:

1. `baseUrl` in the SSG options of the build.
2. `APP_URL` in the shell: `APP_URL=https://my-site.com pnpm run build`.
3. `APP_URL` in `cloudflare.config.ts`, for the mode of the build.
4. `APP_URL` in `.env.<mode>.local`, `.env.local`, `.env.<mode>`, or `.env`.
5. `https://example.com`.

## Generate a sitemap yourself

```typescript
import { generateSitemapFromUrls } from '@cossackframework/framework/sitemap-generator';

const sitemap = generateSitemapFromUrls(['/', '/about'], {
  baseUrl: 'https://example.com',
  defaultPriority: 0.7,
  defaultChangefreq: 'daily',
});
```

| Option | Default |
| --- | --- |
| `baseUrl` | required |
| `defaultPriority` | `0.5` |
| `defaultChangefreq` | `'weekly'` |
| `lastmod` | the current date |

`generateSitemap(routes, options)` takes `SsgRoute` objects instead of URLs. `generateSitemapIndex([{ loc, lastmod }], { baseUrl })` writes an index of several sitemaps.
