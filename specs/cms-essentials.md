# CMS Essentials

Design of publishing, previews, revisions, redirects, images, webhooks, comments and translations. Accounts are in [cms-on-dashboard](cms-on-dashboard.md), SEO in [cms-seo-aeo-geo](cms-seo-aeo-geo.md). Code: `packages/cms/src/server/` unless a path is given.

## Entries

- Statuses are `draft`, `pending`, `scheduled`, `published` and `trash`. Visitors read only `published`.
- `CORE_FIELDS` in `packages/cms/src/collections.ts` lists the fields that collections share.
- When a package upgrade brings new host tables or changes a built-in collection, the host applies the steps on the next request. Declared resources and plugins migrate from Tools → Schema.
- A nested page's ancestors are read in one request, and each is checked against the reader's rule. So an unpublished ancestor hides the URL.

## Scheduling

Saving `published` with a future time stores `scheduled`. Maintenance runs every minute, publishes what is due and takes back entries whose `unpublishAt` has passed. It writes as `system:scheduler`, so webhooks fire at that moment.

## Previews and revisions

- A preview link carries a random token. The database keeps only its hash, the entry and an expiry.
- An autosave is one row per user and entry, and `new` stands for an unsaved entry. Entries with a [room](cms-collaboration.md) use the shared draft instead. The editor sends an autosave as a plain request, because a server method renders the editor again while someone types.
- Restoring a revision does not change the status, publication date, slug, terms, language or place in the tree.

## Permalinks and redirects

- `permalink: 'category'` puts the first term's slug before the entry's. An address with another category redirects to the right one.
- A redirect applies only to a path without content, so it can never hide a page. An exact source wins over the longest prefix.
- When a published entry's URL changes, the same batch records the redirect, moves redirects that pointed at the old URL, and drops one whose source is the new URL. Path changes of a collection or taxonomy do this from the outbox (`path-moves.ts`).

## Images

- An `ImageTransformer` is the Cloudflare Images binding or `sharp`. Without one, images are served as uploaded.
- Variants have fixed widths (`IMAGE_WIDTHS`), so requests cannot fill the storage. The format follows `Accept`. SVG and GIF are never transformed.
- The crop applies to every variant. The focal point is the center of a `fit=cover` cut.
- A tiny WebP on `cms_files.placeholder` is painted behind the image while it loads.

## Webhooks

An after-commit handler queues one delivery per matching webhook in `cms_webhook_deliveries`. Deliveries are signed with HMAC-SHA256 and retry with a delay. Targets must use HTTPS. With `localWebhooks`, private hosts can use HTTP. See [webhooks](../docs/cms/api.md#webhooks).

## Comments

Comments are built in because they need host tables, theme rendering and moderation screens. The table keeps a hash of the address, not the address.

## Translations

- An entry has a `locale` and a `translationGroup`. Each language is its own entry.
- The default language has no URL prefix. Language codes are reserved root slugs.
- User guide: [languages](../docs/cms/languages.md).

## RomeDB notes

- A single record is read as `type::record('<table>', $key)`, which is a lookup and not a scan.
- Relational `UPDATE` and `DELETE` subqueries cannot call RomeQL functions, so redirect statements are guarded by the write's audit row.
