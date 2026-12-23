---
title: 'Notes'
description: 'Review notes that editors leave on an entry, a field, a block or a passage of text.'
---

# Notes

A note is a comment from one editor to another. Visitors never see notes, and they are not part of the entry's revisions or exports. If the entry is open in the dashboard, new notes appear at once for everyone who has it open.

## Leave a note

- On text, select the words and choose Note in the toolbar.
- On a block or a field, use the speech bubble button next to its name.
- To notify someone, choose *Mention someone…*. A reply notifies everyone in the thread.

The Notes panel lists the open and resolved threads. You can reply, resolve and reopen. In [Live Edit](/docs/cms/site-editing.md), the Notes button opens the same panel.

A note follows its text while people edit. If the text is gone, the note stays on the block. If the block is gone, the note is listed under *A removed block*.

The dashboard home lists the open notes for you.

## Settings

Under Settings → Writing:

| Setting | Use |
| --- | --- |
| Open notes hold publishing | You cannot publish or schedule an entry while it has open notes. Off by default. |
| Email people a note names | Sends an email to the people who are mentioned or get a reply. On by default. The site needs a mail sender. |

The [webhook](/docs/cms/api.md#webhooks) events are `note.created` and `note.resolved`.

## Permissions

Everyone who may edit an entry can read, add, resolve and reopen its notes. Authors can change and delete their own notes, and users with `cms:users` can delete any note. If you delete the first note of a thread, its replies are deleted too.

## API

```http
GET    /api/cms/content/posts/<id>/notes?status=open     → { threads: [{ root, replies }] }
POST   /api/cms/content/posts/<id>/notes                 { target, range?, quote?, body } or { parentId, body }
PATCH  /api/cms/notes/<noteId>                           { body } or { status: "open" | "resolved" }
DELETE /api/cms/notes/<noteId>
GET    /api/cms/notes?status=open&limit=50                → { items: [{ collection, entryId, title, status, threads }] }
```

`target` is `entry`, `field:title`, `block:content:<blockId>` or `text:content:<blockId>.text`. A note has at most 4,000 characters, a quote 200, and an entry 500 notes.

A note from the API appears in an open editor after a reload. In server code, use `cms.notes` (`forEntry`, `create`, `edit`, `setStatus`, `remove`).
