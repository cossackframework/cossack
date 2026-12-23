# CMS Cache Headers and Purging

User guide: [cache](../docs/cms/cache.md), with the headers, the tags, what each change purges, and other CDNs. Code: `packages/cms/src/cache.ts` (headers and tags), `packages/cms/src/server/purge.ts`, `cloudflare.ts` in the same folder (the purger), and `packages/cms/app/src/cms/cache.ts`.

- No HTML cache in the CMS. A CDN or proxy holds pages. A copy in the Worker adds little, because the Cache API is per data center and a global purge needs the zone API anyway.
- `max-age=0` with `s-maxage`, so browsers always revalidate and a purge reaches them at once.
- Every tag names the site, because one zone can serve several sites.
- A purge is an outbox row (`cache.purge`), so it survives a crash and retries. Without a purger or a handler, no row is written.
- The Cloudflare purger sends 30 tags per request. A 429 or 5xx retries. Another 4xx is recorded and does not retry. It finds the zone from the host and remembers it for a day.
- Protected entries are `private, no-store`, also when unlocked, because the unlocked page depends on a cookie that shared caches ignore.
- Markdown chosen by `Accept` is `no-store`, because caches key by URL and ignore `Vary`. `?format=md` is the address to cache.
