# Editing Entries

Code: `packages/cms/app/src/cms/` (`block-tree.ts`, `block-panel.ts`, `block-inserter.ts`, `block-errors.ts`) and the entry editor page `pages/dashboard/(cms)/content/[collection]/[id]/`.

## Decisions

- Content is blocks. The word processor is one of them, `core/richtext`, edited in place in the tree. Other settings open in a side panel, and each change applies at once.
- Data blocks (`core/meta`) store values for themes and the API. The site renders nothing for them, and search and excerpts skip them.
- A synced pattern is a block (`core/pattern`). The site expands it one level and prefixes its block IDs. An unsynced pattern is inserted as a copy.
- Bindings (`{{ $.price }}`) resolve when the site renders an entry's blocks ([block references](cms-block-references.md)).
- `entry.content` for themes is every blocks, rich text and Markdown field in declared order. `entry.fields` keeps them apart.
- Errors name a block (`block <id>.<field>`), so the tree can open and show it.
- Saving stays on the page. The first save takes the new ID and replaces the address, without a reload.
- The JSON tab shows the entry as the API answers it. Applying it runs the checks of a normal save.
- Import updates entries whose ID or slug exists and creates the rest. Each goes through a normal save, and refused rows are listed.
- List hooks (`cms.dashboard.entry-actions`, `entry-columns`, `bulk-actions`) add links, plugin commands and columns ([hooks](../docs/cms/hooks.md)).

`dark:` utilities need `@custom-variant dark` in the application's stylesheet, because the UI theme sets a `.dark` class and Tailwind follows the system preference by default.
