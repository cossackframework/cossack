# CMS Cache Headers and Purging

User guide: [cache](../docs/cms/cache.md), with the headers, the tags, what each change purges, and other CDNs. Code: `packages/cms/src/cache.ts` (headers and tags), `packages/cms/src/server/purge.ts`, `cloudflare.ts` in the same folder (the zone purger), and `packages/cms/app/src/cms/cache.ts`. Workers Cache: `packages/cms/app/src/cms/page-cache.ts` (which requests and responses), `worker.ts` in the same folder (`cmsFetch`, `cmsPages`), and `packages/cms/src/cloudflare.ts` (entrypoint and purger).

- The CMS stores no HTML itself. A CDN, a proxy or Workers Cache holds pages.
- `max-age=0` with `s-maxage`, so browsers always revalidate and a purge reaches them at once.
- Every tag names the site, because one zone can serve several sites.
- A purge is an outbox row (`cache.purge`), so it survives a crash and retries. Without a purger or a handler, no row is written.
- The Cloudflare purger sends 30 tags per request. A 429 or 5xx retries. Another 4xx is recorded and does not retry. It finds the zone from the host and remembers it for a day.
- Protected entries are `private, no-store`, also when unlocked, because the unlocked page depends on a cookie that shared caches ignore.
- Markdown chosen by `Accept` is `no-store`, because caches key by URL and ignore `Vary`. `?format=md` is the address to cache.

## Workers Cache

Cache Rules do not apply to responses of a Worker, so on Workers the cached entrypoint `CmsPages` runs the same application behind the uncached default entrypoint.

- The key is the path, the query, the Worker version and `ctx.props`. It has no host, cookie or header. The props are the site ID, its primary host and the origin of the request.
- Requests are denied by default. A cookie that is not on the list goes to the application, so a new session or plugin cookie cannot leak a page. The forwarded request has only `Accept: text/html`, `User-Agent`, `Referer` and `CF-Connecting-IP`. The last three are for counts, logs and rate limits, and must not change a page.
- Responses are denied by default. Workers Cache stores a response without cache headers for two hours, so `storedPage` sets `no-store` unless `cacheHeaders` marked the page.
- The hold goes in `Cloudflare-CDN-Cache-Control`. `Cache-Control` stays as it is for browsers and other CDNs, so `purge.shared` leaves out purgers with `internal: true`.
- The site is resolved on each request, before the cache, so an archived or moved site stops at once (30 seconds in other isolates).
- A purge must run in the entrypoint that owns the cache, so the purger calls `CmsPages.purge()` over RPC.
- Purges are limited per account. After a refusal, one purge of the site covers all events that were queued before it (`workers-cache.behind` and `workers-cache.purged` in the CMS cache).
- A purge of the whole site repeats after at least 35 seconds, at most once a minute, because other processes keep settings for 30 seconds. This applies to every purger.
- Existing projects are not changed by the upgrade, because Workers Cache changes the bill.
- The local runtime has no Workers Cache. The tests use a copy of its key and storage rules.
