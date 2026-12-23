# CMS Dashboard and Content Model

The CMS uses the dashboard package's pages and adds its own under `packages/cms/app/src/pages/dashboard/(cms)/`. For accounts and roles see [cms-on-dashboard](cms-on-dashboard.md).

## Dashboard

- Every collection uses one list and one editor at `/dashboard/content/<collection>`. A plugin's resource uses `/dashboard/content/<owner>.<name>`.
- The CMS replaces the shell's seams: `dashboard/access.ts` (navigation, brand, status items), `lib/permissions.ts`, `services/rbac.ts` and a few more ([dashboard-package](dashboard-package.md)).
- Permissions are patterns: `cms:<area>` for host areas and `<resource>:<action>` for records. The default roles are in `packages/cms/src/permissions.ts`.
- A redirect belongs in middleware, because SSR ignores `redirect()` from `init()`.

## Storage of collections

- Each collection is a document table `r__cms__<name>` without `STRICT`. The database types only system fields. The host validates the rest, and a read tolerates values that no longer fit a changed field.
- Saving a definition is one migration step that adds or drops only indexes. A process that sees a newer hash reloads the definitions.
- A blocks field is a list of `{ _id, type, data, children? }`. The host validates each block's data on write.

## Taxonomies

Terms are rows in `cms_terms` with a path of ancestor IDs (`/a/b/`). A subtree is a prefix match, and a move is one `UPDATE`. Deleting a term moves its children up in the same batch. An entry holds term IDs in an indexed array.

## Other data

- Slugs derive from the title and get `-2`, `-3` until they are unique.
- Media: metadata is in `cms_files`, bytes in object storage. A declared image or PDF type must match the file's signature. Files are served with `nosniff` and a strict CSP.
- Settings are rows of `cms_settings`, checked by declared groups and cached for 30 seconds per isolate.

## Public site

`/` follows the Reading settings. One catch-all route with the lowest priority serves archives, entries, term archives and nested pages. Its middleware also runs for routes registered later, such as `/crpc`, so it acts only on page reads.
