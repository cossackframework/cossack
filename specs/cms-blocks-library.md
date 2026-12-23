# Core Block Library

User guide: [blocks](../docs/cms/blocks.md). Declarations: `packages/cms/src/blocks.ts`. Renderers: `packages/cms/app/src/cms/site-view.ts` and the `*.client.ts` files beside it.

- Single widgets are core blocks. Compositions are patterns. The rest is for plugins. A widget that most page builders have is a core block. A hero, a call to action or a team section is a group of core blocks, so a theme ships it as a pattern.
- Blocks work without scripts. Tabs render with the first panel active and show every panel when scripting is off. The accordion is native `<details>`.
- Icons come from sprites. `cossackCmsIcons()` serves and builds one SVG file per style and category, so a page carries no icon artwork. `ICON_CATEGORIES` is the generated catalog, and writes are checked against it.
- Brand icons are resolved on the server from the URL of a `brand: true` field, so the page carries only the icons it shows.
- A Stat's value is text. The count-up animation keeps the way it is written, so no locale is guessed.
- A map loads only from Google Maps or OpenStreetMap (`MAP_EMBED_URL`), checked on write and again before the iframe.
- Containers of named items start with children, so a new one shows something.
- A plugin's patterns are stored as `<plugin>-<slug>` on grant or theme activation. They never overwrite the site's copy, and a deleted pattern stays deleted.
- A variation is a preset of a block that the inserter offers as its own entry.
