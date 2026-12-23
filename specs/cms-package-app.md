# The CMS Package Is an Application

`packages/cms` is a library (`src/`) and a runnable Cossack application (`app/`). `pnpm dev:cms` runs the application against the workspace sources. `packages/cms/app/README.md` explains the workflow.

- Every file has one source. `app/cossack-recipe.json` lists the groups: `served` is tracked in `app/`, `shell` comes from `packages/dashboard/app/src`, and `rendered` is written by the scaffold.
- `app/scripts/sync.mjs` writes the shell and the files of the `node` + `cms` recipe. `dev`, `build`, `typecheck`, the tests and `prepack` run it. It does not touch `.env`, `storage/` or other plugins. Synced files are ignored by Git, and `app/.npmignore` decides what ships.
- The development application mounts nothing, because its `src/` is the served source itself.
- By default the database is the file `storage/romedb/app.romedb`, opened by the dev server. With a loopback `ROMEDB_URL` the dev server starts `romedb serve`.
- The root `pnpm typecheck` does not replace `pnpm --dir packages/cms/app run typecheck`: the application has its own `tsconfig.json`.
