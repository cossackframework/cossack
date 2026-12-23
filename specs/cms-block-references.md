# Block References and Bindings

User guide: [block references](../docs/cms/block-references.md). Code: `packages/cms/src/block-references.ts` and `bindings.ts`.

- One `{{ }}` syntax for blocks and bindings. JSON inside text needs quote escapes, and a second brace style confuses authors.
- `/}}` ends a tag without a body, so the parser matches tags without knowing block types.
- A body becomes children or a field. A container's body becomes its children. A leaf's body fills the field that the type names in `body`.
- Types opt in with `inline: true`. Plugins declare it in their manifests.
- A quoted attribute keeps its bindings as written. They resolve at render, after parsing, so a value with quotes cannot break a tag.
- An unknown scope is a validation error. The scopes are `$`, `$site` and `$user`. A signed-in page that reads `$user` is `private, no-store`.
- References are parsed again when served. The stored field stays text, because the API, search, exports and editors read it as text. Each isolate keeps 500 parsed texts.
- `validateBlocks` checks references in the Markdown fields of blocks. References in an entry's own top-level Markdown fields render but are not checked on save.
- Rich text has no block references, because it already embeds blocks as nodes. A binding split by formatting stays as written.
- Theme options resolve bindings only, because templates print them as text.
