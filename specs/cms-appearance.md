# Appearance: Themes, Menus and Rich Text

Details are in [themes](cms-themes.md), [navigation](cms-navigation.md), [style](cms-style.md) and [layout](cms-layout.md).

## Themes

- A theme is a plugin with a `theme` field in its manifest. Its templates are presentation and need no grant. Its resources, hooks and network access need one, like any plugin's.
- A theme owns templates, not routes. Routes are fixed at build time and the active theme is a setting read per request, so theme pages stay after a switch and collide. A route that a theme needs is a normal plugin page.
- Every installed theme is in the build, so a switch is a settings write. A missing or invalid theme falls back to the first valid one, then to built-in templates.
- The theme owns the frame. The host never skips `layout`. `SiteView.template` names the entry's template, so a layout can leave out its header for a landing page.
- The default theme is served from the CMS package.

## Menus

- `cms_menus` holds a menu as one JSON tree with a revision. A menu is small and edited as a whole, and rows per item turn one drag into dozens of writes. A stale save writes nothing.
- Entries and terms are stored by ID and resolved at render, so renames keep working and unpublished targets are hidden.
- `cms_menu_locations` assigns menus to a theme's locations by name, so assignments survive a theme switch. Resolved menus are cached for 30 seconds per isolate.

## Rich text

- A `richtext` field stores a ProseMirror document, not HTML, so each client renders it its own way. The editor is TipTap, loaded in the browser only from a `*.client.ts` module.
- `packages/cms/src/richtext.ts` holds the allow-list of nodes, marks, attributes and link schemes. The host checks every write, and the renderer escapes all text.
- A `cmsBlock` node at the top level embeds a block.
- A searchable rich text or blocks field keeps its plain text in `_text_<field>`, which the full-text index covers.

## Password protection

The form posts to the entry's own URL, and a cookie remembers the right password. See [locked entries](cms-invariants.md#1-locked-entries) for what others receive.

## Public URLs

A collection can be served at the site root (`path: ''`). Its entries then share one slug namespace with pages, other root collections, reserved paths and archive bases.
