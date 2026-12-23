# Menus on the Site

User guide: [menus](../docs/cms/menus.md). Code: `packages/cms/src/menus.ts`, `packages/cms/src/server/menus.ts`, and `menuViews` (`site.ts`) and `menuNav` (`site-view.ts`) in the application. How a menu is stored: [appearance](cms-appearance.md#menus).

- The host resolves targets, the application renders. `CmsMenus.forLocation` returns `ResolvedMenuItem[]` with titles and URLs, raw `meta` and the panel's ID. `menuViews` turns them into `MenuItemView[]` with typed `fields` and rendered panels. The site and the API both use it.
- A heading has `url: null`, so a theme can tell a column title from a link.
- A panel is a synced pattern, not blocks inside the item. Patterns already have an editor, revisions and media, and one pattern can serve many menus. The panel adds to the item's children and does not replace them. A deleted pattern gives a plain dropdown.
- Mega or dropdown is inferred from a panel or a heading child, so there is no setting to explain.
- One renderer. `helpers.menu()` and the `core/navigation` block share it, so a theme needs no menu code.
- Other decoration is a field group. The default theme ships icon and badge fields. The icon is a media file.
- Motion is CSS only, chosen with `data-motion`.
- `closeMenusOnFollow` closes an open menu after a click, because client navigation keeps the header.
