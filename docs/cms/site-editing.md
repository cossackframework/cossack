---
title: 'CMS Live Edit'
description: 'Edit an entry and the header, footer and patterns around it on the site itself.'
---

# CMS Live Edit

Signed-in editors see Live Edit in the taskbar of the site. Click a block on the page to change its content and style. You can also preview the page as a desktop, tablet or phone. Visitors see your changes only after you save.

## What you can edit

| Part | Who can edit it |
| --- | --- |
| The content, title, slug and terms of the entry | Users who may update the entry |
| Widget areas of the theme, such as the header and footer | Users with `cms:appearance` |
| Synced patterns. A change applies everywhere that the pattern is used. | Users who may update the pattern |

A dotted outline marks a block that you may not change. Users with `cms:appearance` can also use Live Edit on list pages, such as the home page, for the areas around the list.

You can place a synced pattern in content, but not in a widget area.

Save writes every part that changed. If someone else changed one part, that part shows a conflict and a Reload button, and the others are saved.

The first save of a widget area stores its blocks for the site. Later changes to the theme's default blocks no longer apply. To go back, use *Reset to the theme's default* under Appearance → Widgets.

Edit [menus](/docs/cms/menus.md) and the site title and logo in the dashboard. Templates are code. A theme can make more of its layout editable with [areas with defaults](/docs/cms/themes.md#areas-with-defaults).
