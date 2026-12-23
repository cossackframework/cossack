# Editor Layout

A collection's `editor` field arranges the entry editor's boxes in tabs, sections and the sidebar. The manifest key is in [the manifest guide](../docs/cms/manifest.md#editor). Code: `packages/cms/src/editor-layout.ts`, and `editor-layout-view.ts` and `editor-layout-editor.ts` in the application.

## Boxes

A box has a stable ID: `field:<name>`, `group:<id>`, `taxonomy:<name>`, or one of the editor's own (`seo`, `attributes`, `languages`, `template`, `discussion`, `revisions`). The title and the Publish box are pinned and are not boxes.

## Layout

`EditorLayout = { tabs, sidebar }` is a block tree, so it uses the same editor and validation as content.

- `tabs` holds `editor/tab` blocks. The first has the ID `edit` and cannot move.
- Inside a tab or the sidebar: `editor/section`, `editor/box`, `core/columns`, `core/grid` and `core/paragraph`. Tabs do not nest.
- A tab's block ID is its address (`?tab=pricing`). `json` and `sidebar` are reserved.
- The sidebar is the same on every tab, so the Publish box never leaves the screen.

## Decisions

- The editor always renders from a layout. `resolveEditorLayout` takes the stored layout or the default, merges the plugins' additions, and adds every box that the layout does not name. A new field can therefore never be hidden by an old layout.
- The collection decides placement. A group's `placement` is only the default.
- A collection stores a layout only when someone changed it.
- Plugins declare, they do not filter. A layout is structure, so it can be checked with the manifest and costs nothing per request. Tab IDs get the plugin's name as a prefix. A plugin's box is a field group.
- Errors find their tab. Each tab shows its error count, and a refused save opens the tab with the first error. Hidden tabs stay in the DOM, so block editors keep their state.
- Terms, users and menu items have one column and no tabs.
