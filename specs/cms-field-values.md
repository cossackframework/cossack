# Field Values of Users and Terms

[Field groups](cms-meta-boxes.md) attach to collections, taxonomies, users and menu items. Code: `packages/cms/src/server/field-values.ts`.

| Target | Where the values are |
| --- | --- |
| Entries | Fields of the entry's document |
| Users | A document `r__cms__user_fields:<user id>` |
| Terms | A document `r__cms__tf_<taxonomy>:<term id>`. There is one table per taxonomy, because two taxonomies can give one field name different types. |
| Menu items | `meta` in the menu's JSON. The menu is one value, saved as a whole. |

## Decisions

- Documents, not a JSON column, so `index`, `unique` and references work as they do on entries, and two writers do not overwrite each other.
- The relational row keeps what guards and sign-in read, because a document's field cannot guard a relational write.
- A save sets the changed fields and unsets the cleared ones, in two statements of one write.
- Values use the entry repository's encoding (`storedValue`, `publicValue`).
- The schema planner sees the fields as internal resources (`cms/user_fields`, `cms/tf_<taxonomy>`). Tools → Schema shows them. `cms.schema.resources`, the API and the navigation do not. The names `user_fields` and `tf_*` are reserved.
- A term's document write is guarded by the term's row. A user's has no guard.
- When the last group leaves a taxonomy, its documents stay, because a group can detach by accident, for example when it stops validating. Deleting the taxonomy drops the table.
- Keys that start with `_` belong to the host, such as `_recent_blocks`.
