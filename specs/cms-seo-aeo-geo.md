# SEO and Answer Engines

Code: `packages/cms/src/seo.ts` (schema types, robots, crawlers, graph), `checks.ts`, `to-markdown.ts`, `server/indexnow.ts`, `server/traffic.ts`, and `seo.ts`, `seo-head.ts`, `sitemaps.ts`, `machine.ts` in the application. User guides: [settings](../docs/cms/settings.md) and [health](../docs/cms/health.md).

## Position

Answer engines use indexed pages. Google asks for no special files or markup for them. So the work is good SEO plus three things: content that answers first and names its sources, clear authors and organization, and access and freshness for crawlers. Do not add features that promise a place in AI answers.

## Structured data

- `schemaGraph()` builds one `@graph` per page. The nodes link by `@id`: `<origin>/#organization` (or `#person`), `<origin>/#website`, `<url>#webpage`, `<url>#article`, `<author url>#person`.
- The type is a setting of the collection (`schema`), with a mapping from fields to properties. It does not depend on the collection's name.
- `ARTICLE_TYPES` decides which collections name authors.
- There is no `SearchAction`, and `FAQPage` is off by default, because search engines no longer show results for them.

## Metadata

- Titles and descriptions come from the entry, then the collection's template, then the site's.
- `summary` is one text with several uses: the lead paragraph, the description fallback, `abstract`, the feed and `llms.txt`.
- Robots rules exist per entry, collection and taxonomy. A block can be kept out of snippets (`data-nosnippet`).

## Crawlers

- Crawlers are grouped by purpose (`CRAWLER_GROUPS`): search, AI search, AI training and fetchers that a person starts. `robots.txt` has no effect on fetchers. Everything is allowed by default.
- `Content-Signal` is an optional line that only states a preference.
- Known crawlers are counted per day and page kind in `cms_crawler_visits`. 404s are counted per path in `cms_not_found`. No raw logs are kept.

## Freshness and machine formats

- IndexNow pings run from the outbox. They need the site's public URL.
- `/llms.txt` and Markdown pages (`?format=md` or `Accept: text/markdown`) can be turned off. They cost little, and no engine has promised to use them.
- `news.xml` lists recent entries of `NewsArticle` collections.

## Not built

- Keyphrase density checks and meta keywords, because they do not help.
- Search Console, Bing Webmaster reports and brand monitoring, which are plugin work.
- Redirects to one host form or slash form, and a primary term for breadcrumbs.
