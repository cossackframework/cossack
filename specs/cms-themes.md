# Theme Contract

User guide: [themes](../docs/cms/themes.md), with the files, contexts, views, helpers and loaders. Code: `packages/cms/src/theme.ts`, the theme functions in `packages/cms/src/server/themes.ts`, and `site.ts` and `site-view.ts` in the application. Why a theme is a plugin: [appearance](cms-appearance.md#themes).

- Templates are pure functions over view data. They run on the server and again in the browser, and never read the database.
- One context object. A template destructures what it uses, so a new value is a new key and breaks nothing. Injection by parameter name is not possible, because minifiers rename parameters.
- Page templates get `SiteBasics`, without the widget areas, because page state does not carry them.
- Data comes from loaders in the theme's `server.ts`. The site runs `layout` and the one loader that the template hierarchy picks. A loader reads as the visitor, with the plugin's grants. A failure, a timeout or a result over the limit gives `{}`, never an error page.
- The template hierarchy resolves at render (`templateCandidates`), so a theme switch keeps working. A chosen template that the active theme lacks stays stored and falls back.
- The head merges under the page's, so an entry's title and meta win.
- A plugin's `collections` are site collections (`cms/<name>`), because every site and dashboard path is keyed that way. They are hidden until the plugin is active. A name that another plugin uses makes the plugin invalid.
- Child themes extend one level. The host layers templates, loaders, options, locations, areas and presets slot by slot. A child stores its options under its own name.
- Areas are rows of `cms_areas`, saved with a revision. They survive a theme switch by name.
- There are no render hooks. Plugins add data with loaders and markup with blocks, and nothing rewrites a theme's output. The filters `cms.site.entry-view` and `cms.site.markdown` change an entry's data, not the template's output.
