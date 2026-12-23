# Live Edit

User guide: [Live Edit](../docs/cms/site-editing.md), with the documents, the markers and the saving. Code in `packages/cms/app/src/cms`: `site-editing.ts` (server), `site-editor.ts`, `site-editor.client.ts`, `site-session.ts`.

## Documents

Live Edit edits several `SiteDocument`s at once: the entry's blocks, the theme's widget areas and the synced patterns on the page. Each has its own revision, permission and conflict. A document that the user may not change is locked.

## Decisions

- Templates stay code. A theme makes more of its layout editable by declaring more areas.
- Areas have default blocks. The site renders them until the area has a row in `cms_areas`. The first save stores the blocks as they are then. A reset deletes the row.
- The header and footer are areas of blocks in the default theme. The site blocks (`core/site-logo`, `core/navigation`, `core/search`, `core/languages`) are twins of the helpers.
- The page and the layout share one session. A page's server method renders only the page, so the layout previews its areas with its own method (`previewAreas`). The `siteSession` store connects them.
- Edits write JSON and render again. There is no second format. `helpers.block` adds the markers, so themes do not know about editing.
- The editor loads only in edit mode. A static import reaches every visitor. Visitors get no markers, and editors' pages are `private, no-store`.
- A rich text field opens as one document, although the site splits it into HTML and embedded blocks.
- Every call checks again that the user may update the document. An entry saves through the dashboard's `saveEntry`.

## Limits

- Menus and settings are not documents.
- An area's preview knows the site and the user, but not the entry shown, and it places no forms.
- On a list page only the frame can be edited.
