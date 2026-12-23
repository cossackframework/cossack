# The CMS application

This folder holds the pages, components and API routes of the CMS. Projects do not copy them. They mount them from the `@cossackframework/cms` package.

## Run

```sh
pnpm install            # once, at the repository root
pnpm dev:cms            # http://localhost:3000
```

Open `/dashboard` and finish the setup with `CMS_SETUP_CODE` from `.env`. The first run creates `.env` with a local RomeDB file. If port 3000 is taken, change `PORT` in `.env`.

Only one process can open the RomeDB file. To use RomeDB Studio at the same time, set `ROMEDB_URL` to a local URL such as `http://127.0.0.1:4323`. The dev server then starts `romedb serve` for the same file.

Run `pnpm typecheck` in this folder to check the CMS pages.

## Where to edit

`cossack-recipe.json` lists the files in three groups:

| Group | Source |
| --- | --- |
| `served` | CMS pages and modules. Edit them here. |
| `shell` | The sign-in pages and the dashboard. Edit them in `packages/dashboard/app/src`, then run `pnpm sync` here. |
| `rendered` | `src/cms.config.ts`, which `packages/scaffold/src/cms-recipe.js` writes into a project. |

`pnpm sync` writes all other files here, and git ignores them. It also updates the dependencies in `package.json`. Commit that change after `pnpm install`.

The storage for each runtime is in `../src/storage/`.

## Imports in served code

- Import a file of the project through `@/`, such as `@/cms.config`. List it in `cossack.host` in `../package.json`.
- Import another served file by a relative path, or as `#app/<path>` if it is two or more directories away.
- Import the core as `@cossackframework/cms`, not from `../src`.

If served code needs something new from a project file, increase `cossack.hostTemplate` in the same commit. Older projects then get a message to run `cossack upgrade`.

## Plugins and themes

Git ignores new folders under `src/plugins/`, so you can develop a plugin there. To ship one with the CMS, add it to `served` in `cossack-recipe.json` and to `cossack.plugins` in `../package.json`, and allow it in `.gitignore`.
