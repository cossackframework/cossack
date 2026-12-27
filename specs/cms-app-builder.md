# CMS Foundation and App Builder

The CMS (this repository) is an opinionated foundation: accounts, content, files, extension management. The Platform is an app builder in a separate private repository. It generates plugins against the CMS and depends on published packages, never the reverse.

## Decisions

- The framework knows no database. The CMS reaches RomeDB through `packages/romedb`. The `database` package remains for other applications and for accounts ([cms-on-dashboard](cms-on-dashboard.md)).
- One data contract for RomeDB Cloud, `romedb serve` and a local file.
- Plugins are source. A plugin is rendered into `src/plugins/` at build time. Its code is trusted unless it runs [isolated](cms-plugin-isolation.md). Installing is a build and a deployment. Nothing scans packages while serving.
- Schema is data. Plugins declare resources, and the CMS plans the DDL. A plugin cannot create collections or send raw RomeQL without unrestricted access.
- Extension points are typed and versioned (`@cossackframework/core/hooks`). Filters run before a write under a deadline and have no outside effects. Actions run after the commit, from the outbox. Plugins can provide their own points ([hooks](../docs/cms/hooks.md)).

## RomeDB binding

`packages/romedb` binds RomeDB's client to a request. It holds configuration, engine check, work limits, retries and durable pending writes, and no CMS policy. The engine version it needs is `REQUIRED_ENGINE_VERSION` in `packages/romedb/src/database.ts`. An older one is refused.

- A mutation is one atomic batch. No transaction spans requests, and no plugin code runs between reading and writing.
- A statement that changes no rows does not fail a batch. So an edit is one conditional statement, and its audit and outbox statements carry the same guard. `CmsHost.batch` uses `cms_assertions` rows, whose `CHECK` rolls the batch back.
- IDs are chosen before sending, and the exact request is stored first. A timeout is an unknown outcome. Recover it with the same ID and body, never with a new write. RomeDB keeps receipts for 64 writes. After that a reconciler decides.
- A read can name the sequence it must be at least as fresh as (`afterSequence`).

## Data model

| Data | Storage |
| --- | --- |
| Audit, outbox, grants, files, terms, settings, menus, other host data | Relational tables (`HOST_TABLES` in `packages/cms/src/server/host-schema.ts`) |
| Entries and plugin resources | A document table per resource: `r__<owner>__<name>` |
| Accounts, roles, sessions, sites | The dashboard's ORM tables |
| File bytes | Object storage |

Results are positional. The codec keeps integers, floats, vectors, binary values and record IDs distinct.

## Schema planner

`packages/cms/src/server/schema.ts` compares the live catalog with the declarations and adds what is missing. Renames, backfills, tighter constraints and drops are explicit, versioned steps. Each step is one batch that inserts the next row of `cms_schema_generations`, so of two concurrent migrations one plans again. `cms_migrations` records each step. A code rollback does not undo a migration.

A plugin is active only when its code, schema and grants agree.

## Interfaces the Platform uses

| Step | Interface |
| --- | --- |
| Render or upgrade a plugin | `addPlugin`, `upgradePlugin` from `@cossackframework/scaffold/plugins` |
| Validate | `manifestProblems`, `cossack plugins check --json`, type check, build, tests |
| Describe the application | `cossack specs --json` |
| Migrate and activate | `cms.schema.plan()`, `cms.schema.migrate()`, `cms.plugins.grant()`, `cms.status()` |
| Content types and design | `cms.collections.save()`, `cms.taxonomies.saveDeclaration()`, `cms.themes.activate()`, `cms.menus` |
