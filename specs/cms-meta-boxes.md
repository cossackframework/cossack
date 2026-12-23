# Field Groups

A field group is a set of typed fields with a layout, attached to collections, taxonomies, users or menu items. It is built from field blocks in the block editor. Code: `packages/cms/src/field-groups.ts`, `packages/cms/src/server/field-groups.ts`, and `field-group-view.ts` and `field-group-editor.ts` in the application. Storage of the values: [cms-field-values](cms-field-values.md).

## Model

```ts
{ id, title, description, placement, order, targets, blocks }
```

- `targets` holds `{ kind: 'collection' | 'taxonomy', name }`, `{ kind: 'users' }` or `{ kind: 'menus' }`. The groups are in `cms_field_groups`.
- A group compiles to field declarations (`fieldGroupDeclarations`). Layout blocks add only their children. So queries, indexes, search, the API and themes see fields and never a layout.
- Field names are distinct in a group and across the groups of one target.
- A target's fields appear in its editor as boxes ([editor layout](cms-editor-layout.md)).
- Plugins and themes ship groups in their manifest. They are read-only in the dashboard.

## Repeaters

- The kind `rows` is a list of objects. Each row has an `_id`, so reordering and diffs follow identity. A list holds 200 rows by default and at most 1,000, nested up to 8 levels (`ROW_LIMITS`).
- A row's fields are of the kinds in `ROW_KINDS`, so not blocks or rich text.
- A row field with `index` or `unique` gets an array index on its path, such as `"team".*."links".*."kind"`. `unique` means unique within the entry.
- Filters on an indexed row field are `{ 'team.links.kind': { contains: 'site' } }` or `containsAny`. There are no ranges and no sorting on row fields.

## Conditions

A field block uses `Block.when`, like a form input. A rule can name fields of the group and of the target. In a row it can also name the row's fields and those of the rows above it. `fieldVisibility` runs in the editor and again on write: a hidden field is not required, and its value is cleared.

## Changes

Saving a group plans the schema of its collections. A removed field keeps its values in old documents and loses its index.
