# Co-editing

User guide: [co-editing](../docs/cms/collaboration.md). Code: `packages/cms/src/collab.ts` and `text-merge.ts` (merge rules), `packages/cms/src/server/drafts.ts`, and `packages/cms/app/src/cms/collab/` (`room.ts`, `caret.ts`, `rich-text-collab.client.ts`, `presence.ts`).

## The room

`EntryRoom` is a realtime component with one live instance per entry of a site. It applies changes in the order it receives them, broadcasts them and keeps the shared draft. The page keeps HTTP for saving, uploads and media. A new entry has no room until its first save.

`requireEntryEditor` guards the room: a dashboard user who may update the entry. It runs for every frame, so its answer is kept for five seconds.

## Merge rules

There is no CRDT. The room orders every change, which is enough without offline merging, and a CRDT needs a second storage format.

| Value | Rule |
| --- | --- |
| Text of a plain input (`isTypedText`) | The editor sends `base`, the text that it typed from, with the new text. The room merges the two changes (`mergeText`) and broadcasts the result. `SharedTexts` keeps one change of each text in flight and puts later typing on top of what the room returns. `keepCaret` moves the selection of the focused input when a remote change is drawn. |
| Other scalars | Last write wins. An editor ignores a remote value while its own change of that field is in flight (`PendingKeys`). |
| Blocks | Operations by block ID (`treeOps`, `applyTreeOp`). An operation that no longer applies is dropped. A patch of typed text merges like a plain input. `treeHash` shows a divergence, and the editor then fetches the room's tree. |
| Rich text | `prosemirror-collab` with the room as authority. `StepLog` keeps the last 500 steps per document. An older client reloads the document and loses unconfirmed steps. |

A field with several rich texts travels as one value. Rich text in a block's side panel reaches the document when the panel closes.

## Protocol

| Call | Effect |
| --- | --- |
| `join` | Returns the draft, versions, hashes, revision and peers |
| `set`, `tree`, `blocks`, `steps`, `richText` | One change |
| `presence`, `leave` | A tab's place in the editor |
| `draft` | The room's values, read before a save, so the save holds everyone's words |
| `saved`, `reload` | Read the record again after a save or an outside change |
| `note` | A [note](cms-notes.md) action |

`join` and `saved` compare the record's revision with the draft's. If something else wrote the record, `diverged` is set and the editor offers a reload.

## Draft and presence

- `cms_drafts` has one row per entry, written one second after the last change and at least every five seconds. A draft too large to be saved as an entry is refused by size (`saveBytes`), and the room then keeps it in memory and warns.
- A peer is a browser tab. It sends presence every 15 seconds and is dropped after 30. Each tab also forgets silent peers by its own clock, because a restarted room sends no `left`.
- The entries list reads who is editing from the draft rows (90 seconds).
- The room's event handlers are named `receive*`, because a handler with the name of a prop is replaced by the prop.
