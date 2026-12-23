# Notes

Review comments of editors on an entry. User guide: [notes](../docs/cms/notes.md). Code: `packages/cms/src/notes.ts` (shapes and rules), `packages/cms/src/server/notes.ts` (rows), and in `packages/cms/app/src/cms`: `notes-rail.ts`, `notes-announce.ts`, `collab/rich-text-notes.client.ts`.

## Data

- `cms_notes` holds a thread as a root (`parent_id` null, with the status) and its replies. `cms_note_mentions` says who a note names or answers, and when they saw it.
- Notes are never in the entry's record.
- A body is plain text with `@[Name](userId)` for a mention.

## Anchors

`target` is `entry`, `field:<name>`, `block:<field>:<blockId>` or `text:<richTextPath>`. A text note also stores its range and the quoted words.

- In an open editor the range follows the document. When the editor opens, a note is placed at its range if that still holds the quote, else at the nearest match.
- The tab that saves writes the moved ranges back.
- A note whose words or block are gone stays in the list as detached. It is never an error.

## Rules

- Everyone who may edit the entry can read, write, reply and resolve. Authors edit their own notes. Authors and user managers delete.
- Writes go through the entry's [room](cms-collaboration.md), which broadcasts them, or through the API. Live Edit has no room, so it uses the API and does not write moved ranges.
- With "Open notes hold publishing" on, the repository refuses to publish or schedule an entry that is not live and has open notes, for every writer. A live or scheduled entry can still be updated.
- Announcements (webhooks and email) are an outbox row, `note.announced`, in the note's own write. Plugin resources have no note webhooks.
- Maintenance deletes notes of entries that no longer exist. It keeps notes of a resource that is no longer declared.
