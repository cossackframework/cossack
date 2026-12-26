---
title: 'Co-editing'
description: 'Several people edit one entry at the same time.'
---

# Co-editing

When several people open the same saved entry in the dashboard, they edit it together. Everyone sees the text, cursors and block changes of the others. There is no lock and nothing to configure. On Cloudflare the shared room is a Durable Object. On Node it is in the server process.

## What to expect

- Avatars in the header show who is in the entry. A colored outline shows the field or block that each person edits.
- Anyone can save or publish. A save includes the changes of everyone, and the revision records who saved.
- Unsaved changes stay in a shared draft. They are there when someone opens the entry again.
- If your connection drops, the editor shows *Reconnecting…*. The text that you type until it reconnects is lost.
- If something else changes the entry, such as the API or an import, the editor offers *Reload the draft from the entry*.
- A new entry has no shared draft until its first save.

Only signed-in users who may update the entry can join. Application passwords cannot join.

## How changes merge

| Content | Rule |
| --- | --- |
| Title, summary and other plain or Markdown text fields | Text from several people merges by character. |
| Slug, status, dates, terms, SEO settings, field groups | The last change to each field wins. |
| Blocks | Changes to different blocks do not affect each other. In one block, text that you type merges by character. For each other setting, the last change wins. |
| Rich text | Text from several people merges by character. |

The rich text of a block that you edit in the side panel is shared when you close the panel. A rich text field with multiple items merges as one value, so the last change wins.

## Size limit

An entry must fit in one database request. On RomeDB Cloud this is about 150 to 220 KB of content. On a local RomeDB 0.2.23 or later it is about eight times more. The editor warns when a draft is too large, and does not save it.
