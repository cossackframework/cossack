---
title: 'CMS Menus'
description: 'Build navigation menus, mega menus and mobile menus, and draw them in a theme.'
---

# CMS Menus

Build a menu under Appearance → Menus and assign it to a location of the theme, such as `primary` or `footer`. A theme draws a location with one line:

```ts
${helpers.menu('primary')}
```

## Items

| Kind | Target |
| --- | --- |
| Entry | A page, post or other entry with a URL. |
| Archive | The archive of a collection. |
| Term | A category, tag or other term with a URL. |
| Custom link | `https://`, `http://`, `/`, `#`, `mailto:` or `tel:`. |
| Heading | A label without a URL, for a column of a mega menu. |

- An empty label uses the title of the target. If the target is deleted or a draft, the site does not show the item, and its children move up a level.
- An item can have a description (at most 300 characters), CSS classes, and custom attributes such as `data-track`.
- A menu holds at most 300 items, five levels deep.

### Field groups on items

A field group with the target Menu items adds fields to every item. Templates read the values from `item.fields`. The default theme has an icon and a badge.

## Mega menus

A top-level item opens as a mega menu if it has a panel or a heading below it. Other items open as a dropdown.

- A heading groups the links under it in a column.
- The panel is a synced [pattern](/docs/cms/blocks.md#patterns) next to the columns, such as a featured card.

## In themes

```ts
${helpers.menu('footer', { style: 'inline', label: __('Footer') })}
```

The first argument is a location or a list of items. The result is null for an empty menu.

| Option | Values |
| --- | --- |
| `style` | `dropdowns` (the default) is a header menu. `inline` is one row for footers. `list` is a tree for sidebars. |
| `motion` | How dropdowns open: `rise` (the default), `fade`, `scale` or `none`. |
| `mobile` | The location or items for the drawer on small screens. The default is the same menu. |
| `collapse` | The width below which the row becomes a drawer: `md` (768px, the default) or `lg` (1024px). |
| `label` | The accessible name. The default is the label of the location. |
| `class` | Class names for the `nav`. |

To draw a menu yourself, read `site.menus[location]`. Each item has `id`, `label`, `url` (null for a heading), `kind`, `newTab`, `description`, `className`, `attributes`, `fields`, `panel` (blocks or null) and `children`. If no menu is assigned, `primary` lists the published top-level pages.

Style the menu through the `cms-nav-*` and `cms-mega-*` classes and these variables: `--cms-nav-duration`, `--cms-nav-ease`, `--cms-nav-offset` and `--cms-nav-close-delay`. You can add your own motion:

```css
.cms-nav[data-motion="swing"] { --cms-nav-closed: rotateX(-20deg) }
```

## Small screens

Below the `collapse` width, a button opens the menu as a drawer under the header. Give the header `position: relative`. Panels are not shown in the drawer.

To show a shorter menu on phones, declare a second location and name it:

```ts
${helpers.menu('primary', { mobile: 'mobile', collapse: 'lg' })}
```

## The Navigation block

The Navigation block (`core/navigation`) draws a location with the same options. Editors can place it in widget areas and in content.

## API

`GET /api/cms/menus/<location>` returns the menu for a headless site:

```json
{
  "location": "primary",
  "assigned": true,
  "items": [
    { "id": "products", "label": "Products", "url": "/products", "kind": "link", "newTab": false, "description": "Everything we make",
      "className": "", "attributes": {}, "fields": {}, "panel": null, "children": [] }
  ]
}
```

`assigned` is false and `items` is empty if the location has no menu.

To create and change menus, see [Management API, CLI and MCP](/docs/cms/api.md#menu-data). A plugin can change or refuse a menu with the [`cms.menu.before-save`](/docs/cms/hooks.md#terms-comments-and-menus) filter. For translations, see [Languages](/docs/cms/languages.md#menus-terms-and-settings).
