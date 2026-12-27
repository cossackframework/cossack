---
title: 'Static Site Generation (SSG)'
description: 'Render pages to HTML files at build time.'
---

# Static Site Generation (SSG)

SSG renders a page to an HTML file during the build. Use it for pages that are the same for every visitor, such as marketing pages, blogs, and documentation.

```typescript
import { Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ ssg: true })
export default class About extends Cossack {
  render() {
    return html`<h1>About Us</h1>`;
  }
}
```

`pnpm run build` writes `about/index.html` to the client files: `dist/client` on Node.js, `.cloudflare/output/v1/workers/default/assets` on Cloudflare. Static pages must use the `http` transport.

## Dynamic routes

List the params to render with `generateStaticParams`. Each entry must contain every param of the route:

```typescript
import { Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({
  ssg: {
    enabled: true,
    generateStaticParams: async () => {
      return [{ username: 'alice' }, { username: 'bob' }, { username: 'charlie' }];
    },
  },
})
export class UserProfile extends Cossack {
  render() {
    const name = this.c.req.param('username');
    return html`<h1>User: ${name}</h1>`;
  }
}
```

This writes `users/alice/index.html` and so on.

Set `ssg: { enabled: false }` to turn SSG off for a page.

## Public pages only

The build renders each page as an anonymous GET request that runs through your global, layout, and page middleware. There is no user, session cookie, or Worker binding. `config('app.url')` is available.

The build fails if a page redirects, denies the request, sets a cookie, is marked as private, or varies by credentials. It also fails if the page or its cleanup throws. Use SSR for such pages.

## Pages that render per request

These pages are not rendered at build time, even if they ask for SSG:

- Pages below a layout with `ssg: false`. Use it on a layout that reads the request or a database.
- Pages of a rendered plugin, because the application decides for each request whether the plugin is active.

```typescript
// src/pages/(site)/layout.ts: the menus come from the database
@Page({ transport: 'http', ssg: false })
export default class SiteLayout extends Cossack { /* … */ }
```

## Configuration

Set the options in `vite.config.ts`, or use `ssg: false` to turn SSG off:

```typescript
export default cossackApp({
  ssg: {
    baseUrl: 'https://example.com',
  },
});
```

| Option | Default |
| --- | --- |
| `enabled` | `true` |
| `baseUrl` | `APP_URL`. See [Base URL](./sitemap.md#base-url). |
| `outDir` | The output directory of the client build. |
| `plugins` | None. Vite plugins that your page source needs, such as plugins with virtual modules. Pass new instances. |

`pnpm exec cossack ssg` runs the same build. `APP_URL` is read during the build, so select the mode there: `pnpm exec cossack build --mode staging`.

SSG uses the `resolve.alias` of your Vite configuration. It does not use the plugins of your configuration, so list those that your page source needs in `plugins`.

SSG uses the `App` export of `src/App.ts` and the `template` export of `src/root.ts`. A default export also works.

## Imported assets

An asset that a page, a layout, or `App` imports, such as `import font from './x.woff2?url'`, has the same URL in the HTML file as in the client build. If only server code uses it, such as `init()`, the build writes the file when a static page refers to it. This does not apply to a stylesheet imported with `?url`: import it from browser code too, or put it in `public/`.

## Output

Next to the HTML files, the build writes these files in the output directory:

| File | Content |
| --- | --- |
| `sitemap.xml` | The [sitemap](./sitemap.md). |
| `routes.json` | The rendered URLs. |
| `cossack-ssg-report.json` | The result of each route: `rendered`, `skipped`, or `failed`, with a `diagnostic.code` and an explanation. |

If one page fails, the build publishes no HTML files. Read the report to find the page and the reason.

If you do not use the `cossackApp()` preset, put `cossackSsg()` after the other Cossack plugins. Otherwise the build fails with `COSSACK_SSG_PLUGIN_COMPATIBILITY`.
