# Updates after 1.0.0

How a project moves from one release to the next without work, and what each release must keep. User guide: [upgrading](../docs/upgrading.md). Merging: [upgrade-merges.md](./upgrade-merges.md).

## The upgrade runs the new release's code

`cossack upgrade` resolves the tag. For a newer release it installs that release's `cossack` in a temporary folder and runs `cossack upgrade <dir> --tag <exact version>` with the same options (`packages/cossack/src/upgrade-handoff.js`). A bug in an installed CLI can then be fixed by the next release.

- Every release must accept the arguments of `handoffArguments()` and print one JSON result with `--json`. An installed 1.0.0 keeps passing them. A test checks this.
- The version decides, not a flag: the fetched CLI has the target's version, so it does not hand over again.
- For an older release named by its exact version, the installed CLI does the work, because it knows both releases.

## The framework's tables have their own migrations

`packages/database/src/tables` holds the account and cache models and their migrations. The project spreads the lists, so a release changes the tables without a change to the project.

- A migration here is `managed: true`. Managed migrations run first, so a new database has every packaged column before the project's own migrations.
- After 1.0.0 a minor release only adds: a nullable column, a column with a default, a table or an index. The previous version of the application must keep working on the new schema, because old and new servers run together during a deployment.
- `migration generate` and `squash` leave out what a managed entity declares (`schema/managed.ts`).
- A project adds columns with a class that extends the packaged one. The ORM then uses that class wherever the packaged one is queried.
- A project that registers its own class for a packaged table gets an error that names the class to extend.

## An upgrade is tested with real packages

`pnpm test:upgrade` (`scripts/test-upgrade.mjs`) packs the workspace as two releases that come after the last published one, and serves them beside npm from a local registry. It creates a dashboard and a CMS project with the published CLI, adds and edits files, saves data, and upgrades twice.

- The first upgrade is the real one: published release to workspace. The second goes through the workspace's installed CLI, and its release adds a column to `users`.
- An upgrade may change only `package.json` and `pnpm-workspace.yaml`. Type check, build, pages and saved data must work after each one.
- `movePackagedTables()` makes the one manual change of 1.0.0. Remove it when the last published release has `@cossackframework/database/tables`.
