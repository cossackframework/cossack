---
title: "The example plugin"
description: "What a CMS plugin can add, and where each part is in its source."
---

# The example plugin

This page is the Markdown file `pages/(site)/example/guide.md` of the plugin. It has the header and footer of the active theme, because it is in `(site)`. It answers only while the plugin is active.

| Part | File |
| --- | --- |
| The Example page and its menu link | `pages/dashboard/example/index.ts`, `ui.slots` in `plugin.json` |
| The reading list | `resources` in `plugin.json` |
| Notices, taskbar counts, quick actions, a note in the Markdown of entries | `server.ts` |
| The overview box, the Callout block and its stylesheet | `ui.ts`, `assets/example.css` |
