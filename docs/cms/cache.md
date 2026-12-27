---
title: 'CMS Cache'
description: 'Cache headers and tags of the site, and how changes purge Cloudflare or another CDN.'
---

# CMS Cache

The CMS sends cache headers with each public page, and purges the pages that a change affects. A cache holds the pages: Workers Cache on Cloudflare Workers, or a CDN or reverse proxy in front of a Node server.

| Runtime | Cache | Purge |
| --- | --- | --- |
| Cloudflare Workers | [Workers Cache](#cloudflare-workers), set up in new projects | From the Worker. It needs no token. |
| Node behind Cloudflare | [A cache rule](#node-behind-cloudflare) | With `CLOUDFLARE_API_TOKEN` |
| Another CDN or proxy | Its own rules | [A plugin or a purger](#another-cdn-or-proxy) |

## Cloudflare Workers

The Worker checks each request first. If a visitor asks for a page of the site, the `CmsPages` entrypoint answers from Workers Cache, and the page is not rendered again. All other requests go to the application.

Two files set this up. In `src/index.ts`:

```ts
import { cmsFetch, cmsPages } from '@cossackframework/cms/app/cms/worker';

export const CmsPages = cmsPages(app.fetch);

export default {
  fetch: cmsFetch(app.fetch),
};
```

In `cloudflare.config.ts`:

```ts
exports: {
  CmsPages: exports.worker({ cache: { enabled: true } }),
}
```

To turn the cache off, use `fetch: app.fetch`, and remove `CmsPages` from both files. A cache rule of the zone does not work here, because Cloudflare does not apply it to responses of a Worker.

> **Cost:** Workers Cache changes what Cloudflare bills. Each request to the Worker counts, also for static files, which are free without it. The call to `CmsPages` counts as one more request. A page from the cache uses no CPU time in `CmsPages`. See [Workers Cache](https://developers.cloudflare.com/workers/cache/).

### Which requests use the cache

The request must be `GET` or `HEAD`, for a page, feed, sitemap, `robots.txt`, `llms.txt` or the web manifest. The application answers when the request has one of these:

- A cookie, except the known cookies of analytics tools and of Cloudflare. A session, an unlocked entry and a chosen language are cookies.
- An `Authorization` header, or a sign-in from Cloudflare Access.
- `?edit`, a preview token, or the result of a form, comment or password.
- An `Accept` header that asks for Markdown or JSON.
- A path of the dashboard, the API, media, search or [your own pages](/docs/cms/custom-pages.md).

Each site and each address has its own copy. The page does not see the other headers of the visitor, such as `Accept-Language` or the country. If your theme or a middleware needs them, or sets its own cookie, use the options:

```ts
fetch: cmsFetch(app.fetch, {
  ignoreCookies: ['cookie_consent'],
  skip: request => new URL(request.url).pathname.startsWith('/offers'),
}),
```

| Option | Use |
| --- | --- |
| `ignoreCookies` | Names of cookies that never change a page. |
| `skip` | Return `true` for a request that must not use the cache. |

### Limits

- A page from the cache does not run the application. [Health](/docs/cms/health.md) then counts only the crawler visits and missing pages that reach it, and your middleware does not run.
- A page with a [CSP nonce](/docs/content-security-policy.md), a `Set-Cookie` header or a `Vary` header other than `Accept` is not stored.
- Cloudflare allows about 5 purges a minute for each account, and 25 at once. If it refuses a purge, the CMS tries again later and then purges the whole site one time.
- Another process can use old settings for 30 seconds. So after a purge of every page, the CMS purges once more, one or two minutes later.
- A page that depends on the time can be late by the hold, such as a form with a closing date. The form still refuses late answers.
- Each deploy starts with an empty cache.
- Development does not use the cache. To check a deployed site, request a page two times without cookies and look for `Cf-Cache-Status: HIT`.

## Node behind Cloudflare

1. Add a cache rule for the hostname of the site. Make everything eligible for cache, and set the edge TTL to "use cache-control header if present, bypass cache if not".
2. Set `CLOUDFLARE_API_TOKEN` in `.env`.

| Variable | Use |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | An API token with Zone → Cache Purge. It also needs Zone → Zone Read if you do not set the zone ID. |
| `CLOUDFLARE_ZONE_ID` | The zone to purge. Without it, the CMS finds the zone from the host of the site. |

## Headers

```http
Cache-Control: public, max-age=0, s-maxage=300, stale-while-revalidate=60
Cache-Tag: cms:main,cms:main:c:posts,cms:main:e:posts:0193…
```

Settings → Cache → Hold pages sets `s-maxage`. The automatic value is five minutes, or one day if a purger is configured. Workers Cache does not change this header. It gets the same hold, one day if automatic, in a header that the visitor does not see. A 404 page is held for one minute at most.

These responses are never cached: pages for signed-in users, Live Edit, preview links, form results, password-protected and members-only entries, and Markdown that a client requests with `Accept: text/markdown`. Use `?format=md` for Markdown that a cache can hold.

| Tag | Pages |
| --- | --- |
| `cms:<site>` | Every page. `<site>` is `main` or the ID of a network site. |
| `cms:<site>:c:<collection>` | Entries of the collection, and pages that list them. |
| `cms:<site>:e:<collection>:<id>` | One entry. |
| `cms:<site>:t:<taxonomy>:<slug>` | A term archive. |
| `cms:<site>:p:<path>` | One address, only in Workers Cache. |

## What a change purges

| Change | Purge |
| --- | --- |
| A published entry changes, goes live or is removed | The entry, its collection and its URL |
| A comment changes | The entry |
| An entry in a menu, settings, menus, widget areas, themes, plugins, patterns, forms, terms, redirects or existing media change | Every page |

Drafts, private collections, new media files and the resources of a plugin purge nothing. A plugin that shows its resources on the site can purge with the host: `host.purge.queue(reason, { tags, urls })`. This needs [unrestricted access](/docs/cms/plugins.md#unrestricted-access).

After a deploy on Node, purge every page under Tools → Cache, with `cossack cms cache purge`, or with `POST /api/cms/cache/purge`. Tools → Cache also shows the last purges and their errors.

## Another CDN or proxy

A plugin can purge another cache. List `cms.cache.purge` under `hooks` in the manifest and handle it in `server.ts`. Throw an error to retry later:

```ts
import { cachePurge } from '@cossackframework/cms';
import type { PluginContext } from '@cossackframework/cms/server';

export function register(context: PluginContext) {
  context.hooks.addAction(cachePurge, async event => {
    const response = await context.fetch('https://api.example-cdn.com/purge', { method: 'POST', body: JSON.stringify({ tags: event.tags, urls: event.urls }) });
    if (response.status === 429 || response.status >= 500) throw new Error(`The CDN answered ${response.status}.`);
  });
}
```

Or add purgers to `options` in `src/cms.config.ts`: `purgers: [{ name, purge(event, { cache, signal }) }]`. Throw a `PurgeError` with `retry: false` to stop without a retry.
