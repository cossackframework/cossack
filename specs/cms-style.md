# Block Styles and Presets

User guide: [backgrounds](../docs/cms/themes.md#backgrounds) and [the manifest of a theme](../docs/cms/themes.md#the-manifest). Code: `packages/cms/src/block-shape.ts` (`STYLE_PROPERTIES`), `theme.ts` (presets, attributes, CSS check) and `style-controls.ts` in the application.

## Decisions

- Values are preset slugs, not CSS. `Block.style` holds slugs, media IDs and flags. So a theme can restyle every page, a palette change needs no save, and nobody can inject CSS. The one exception is a hex color, which cannot carry a `url()`.
- A missing slug falls back to the inherited value. Core does not check slugs against the palette, because palettes change.
- Style is outside the type's `data`, next to `layout`. Properties that a block does not support are dropped on save. `supports` narrows or widens the defaults of the block's category.
- Presets are layered: core defaults, the parent theme, the theme, then the site's changes in the `appearance.presets` setting. The setting is keyed by theme, so a switch keeps each theme's changes.
- One wrapper. A styled block renders in `div.cms-block` with a class per property and custom properties such as `--cms-color-brand`. A block without a style has no wrapper. A wrapper you can see is also `cms-box`, which drops the outer margins of its first and last blocks.
- A background's `url()` is made at render from the media ID, so none is stored. Media IDs in `style` count as uses of the file.
- Custom CSS is for the whole site (`appearance.customCss`, 20,000 characters). `customCssProblem` refuses `@import`, `url()`, image functions, scripts and tags.
- A block's ID can be chosen, so bindings (`{{ $.content#hero.title }}`) and the API can name it. Notes on the old ID stay with the old ID.
- Borders, shadows, font families and styles per width are left out. Each can be a new preset kind when a theme needs it.
