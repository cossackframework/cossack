---
title: 'Health and Traffic'
description: 'The Health page: problems to fix, crawler visits, missing pages and the search index.'
---

# Health and Traffic

Tools → Health shows what to fix so that search and answer engines can read the site.

## Findings

The page lists problems and links to the setting or the entries to fix. Examples are a site that is hidden from search engines, a missing mail sender or `APP_URL`, crawlers that robots.txt blocks, articles without a summary, and authors without a bio.

## Crawler visits

The table counts requests from known search engines and AI crawlers, by day and by kind of page. Browsers are not counted. If an AI crawler never appears, look at Settings → Crawlers and at the bot settings of your CDN. Requests that a cache answers are not counted. Each server keeps the counts in memory and saves them about once a minute, so a server that stops loses the last ones.

## Missing pages

The page lists addresses that answered 404, with the number of hits and the last referrer. Redirect creates a redirect for an address, and Dismiss removes it from the list.

## Site search

The page shows how many entries the search index holds. Rebuild clears the index and fills it again in the background. You need the Manage settings permission.

## Retention

Crawler visits are deleted after 90 days. A missing page with fewer than three hits is deleted 30 days after its last hit.

## In code

`cms.traffic` has `visits`, `notFound`, `recordVisit`, `recordNotFound` and `forgetNotFound`.
