# Nested Blocks and Layout

User guide: [widths and full-width sections](../docs/cms/themes.md#widths-and-full-width-sections). Code: `packages/cms/src/blocks.ts`, `block-shape.ts`, and `site-view.ts` and `blocks.css` in the application.

## Nesting

- `Block.children` is optional. A type that can hold children declares `children: { allowed?, max? }`.
- The limits are global: 200 blocks per field and 8 levels, with distinct IDs in the whole tree. Validation, media, diffs and patterns walk the tree.
- The containers are `core/group`, `core/columns` with `core/column`, and `core/grid`. There is no free canvas, because absolute positions fight responsive design and themes.

## Responsive display

- The content root is a query container, and the stylesheet uses `@container`. So columns in a narrow column stack by themselves, and the editor can preview a phone by narrowing the root, without an iframe.
- `layout.hide` (`sm`, `md`, `lg`) is on every block, outside the type's `data`. A hidden block is still in the HTML, and the editor shows it dimmed.
- There are no overrides of other fields per width.

## Constrained layout

- `helpers.layout(blocks)` wraps each top-level block in `div.cms-item[data-align]`. The block chooses its width and the theme sets the measures (`--cms-content`, `--cms-wide`, `--cms-narrow`, `--cms-gutter`).
- The item is also the query container, so a block responds to the width it has.
- A full-width group renders its children as items again, so its text keeps the content width.
- A block with a padding preset sets the gutter to zero for its content, so gutters never add up.
- Do not use negative margins to reach the window's edge. The scroll bar and the narrowed preview break them.

Templates stay code. The user's layout is blocks in a template's slots.
