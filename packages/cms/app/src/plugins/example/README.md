# The example plugin

This plugin uses most of what a CMS plugin can do. Copy from it, or try it with `pnpm dev:cms`. It is for development only and is not part of the published package.

Under Plugins, grant `example`. Then:

| What | Where it shows | Source |
| --- | --- | --- |
| A menu link with an icon | Dashboard navigation: Example | `ui.slots['dashboard.nav']` in `plugin.json` |
| A dashboard page | `/dashboard/example` | `pages/dashboard/example/index.ts` |
| Its own records | The reading list on that page | `resources` in `plugin.json`, `plugins.for('example')` |
| A query on posts, through a grant | The posts by status on that page | `permissions.resources`, `resource('cms/posts').count()` |
| A data rule | An address that is not `https://`, `http://` or `/…` fails | `beforeWrite` in `server.ts` |
| A notice | Above each dashboard page. Settings → Plugins turns it off. | `cms.dashboard.notices` in `server.ts` |
| A count on the taskbar | Reading list (n) at the bottom of the dashboard | `cms.dashboard.taskbar` in `server.ts` |
| A quick action | "Add to reading list" under each entry in a list | `cms.dashboard.entry-actions` in `server.ts` |
| A box on the overview | Dashboard home | `slots['dashboard.overview']` in `ui.ts` |
| A block and its stylesheet | Callout, in the block picker and on the site | `blocks` in `plugin.json`, `ui.ts`, `assets/example.css` |
| A note in the Markdown of entries | `/<entry>?format=md` | `cms.site.markdown` in `server.ts` |
| A Markdown page | `/example/guide` | `pages/(site)/example/guide.md` |
| Settings | Settings → Plugins → Example plugin | `settings` in `plugin.json` |
| A command | `cossack example:stats` | `commands` in `plugin.json`, `server.ts` |
