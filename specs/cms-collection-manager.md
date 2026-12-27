# Collections: Features, Field Groups and Template

A collection is a definition: data that the host turns into a resource. Code: `packages/cms/src/collections.ts`, and `cms.collections.save` in `packages/cms/src/server/collections.ts`.

| Part | Purpose |
| --- | --- |
| Features | Standard fields with fixed names: `content`, `excerpt`, `featuredImage`, `revisions`, `password`, `members`. Themes and code can rely on them. |
| Field groups | Reusable custom fields ([field groups](cms-meta-boxes.md)) |
| Content template | The blocks that a new entry's `content` starts with |
| Editor layout | Where each box is in the editor ([editor layout](cms-editor-layout.md)) |

## Decisions

- Custom fields come only from field groups, so a field is defined in one place. `fields` in a definition is for modules and plugins, and the manager shows them read-only.
- `title` is always on, because lists, search and slugs need it. No group may use a name in `RESERVED_FIELDS`.
- The group owns its attachment. `FieldGroup.targets` is the only list, so nothing can disagree. A collection target has its own `order`. `cms.collections.save(definition, principal, { groups })` rewrites the targets and plans the schema once.
- The template belongs to the `content` feature. Its text can bind to fields (`{{ $.price }}`). When a bound field is gone, the binding stays, the manager warns, and the site renders nothing.
- `templateLock` is `insert` (reorder only) or `all` (fill in only).
- `managed: true` marks a collection with its own screens, such as forms. The manager hides it, and groups cannot target it.
- A custom field is not printed on the site by itself. A block's binding or the theme shows it, so internal fields stay off the page.
