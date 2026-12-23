# Upgrades and Ejected Copies

User guides: [upgrading](../docs/upgrading.md) and [`cossack eject`](../docs/cossack-cli.md#cossack-eject-package-path). Code: `packages/cossack/src/commands/upgrade.js`, `packages/cossack/src/eject.js`, `packages/scaffold/src/merge.js`.

## Decisions

- No project records its scaffold files. The recipe is in `package.json#cossack` (`runtime`, `features`, `packages`, `template`). An upgrade changes dependencies, writes missing host files and never edits a project file ([package-routes](package-routes.md)).
- Dependencies get a merge per key. The baseline is the release that the project declares, rendered again.
- `cossack add`, `remove` and `adapter` compare a project's file with what the current recipe renders and merge the edits. A clash on the same lines stops the command.
- Only ejected copies and plugins are merged by an upgrade. `.cossack/scaffold.json` and `.cossack/plugins.json` record them. `.cossack/base/<sha256>` holds the text each one was made from. The folder is committed, so a fresh clone can merge. The base is stored rather than rendered again, because a linked or unpublished version cannot be rendered. Unused bases are deleted.
- A project with a copied CMS is refused with `COSSACK_UPGRADE_CMS_COPIED`. There is no migration.

## Ejecting

Only pages, layouts, loading states, config files and whole plugins can be ejected, because only these can be overridden. The package's own code imports its other modules by relative path and never uses a copy.

Imports inside the package are rewritten to its public specifiers, so the copy and the package share module instances. The rewrite depends only on the text and the path. An upgrade applies it to the new package text before it merges.

A record is `ejected: { <path>: { package, version, source, base } }`.

## Merging

`mergeText(base, ours, theirs)` is a three-way line merge (`node-diff3`). It keeps the file's line endings and refuses files over 1 MiB.

| State | Result |
| --- | --- |
| Only the package changed | the new text is written |
| Only the project changed | the file is kept |
| Both changed, clean merge | the merged text is written |
| Both changed, conflict | the file is kept and listed, and the command exits 0 |

`--conflicts=markers` writes both versions into the file and records the new base. A later upgrade refuses to run while markers remain (`COSSACK_UPGRADE_UNRESOLVED_CONFLICT`). `--json` carries the conflicts, so a pipeline can open a pull request ([cms-updates](cms-updates.md)).
