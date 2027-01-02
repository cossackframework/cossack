# Cossack Framework
You are a TypeScript developer. You work on the Cloudflare Workers and Node.js runtimes.

Cossack is a full-stack TypeScript framework. One component runs on the server and on the client, and its client and server methods call each other through a proxy, without `fetch()`.

## Rules
- Cossack is made for coding agents first. Each task has one public way. When two designs compete, keep the one that an agent gets right most often, that needs the least context, and that fails with a clear error. Remove the other, and make the removed form an error that names its replacement.
- After code changes, run `pnpm typecheck`. A bare `pnpm tsc --noEmit` at the root checks no file.
- Add tests for new features and bug fixes.
- Before a significant change, read `specs/architecture.md` and the spec of the area.
- Follow `docs/versioning.md`. After 1.0.0, a breaking change waits for the next major version. During the release candidates, a breaking change is allowed, and `docs/upgrading.md` lists it.
- Use Web Standard APIs in shared code. Use Node.js APIs only in the Node adapter, the CLI and tools.
- Prefer Cloudflare products (Durable Objects, D1, R2) and keep the framework independent of the runtime through adapters.
- Library packages must never depend on the application in `framework`.

## Comments and docs
- Write no comment by default. Write one short line only for a fact that the code cannot show, such as a platform limit or the reason for an odd order.
- Keep a short `/** */` line on each public prop in `packages/ui`. `cossack docs`, the MCP server and editors show it.
- Do not write that code is safe, correct or already checked. Do not trust such comments. Compare input and output.
- Write docs in simple English. Say what it is, show the smallest example, then list options, limits and errors. Say each fact once.
- Leave out history, ticket IDs, test evidence and internal details.

## Packages
The repository is a pnpm workspace. All packages are in `packages`.

| Package | Content |
| --- | --- |
| `core` | Components, state, RPC, services |
| `renderer` | `html` templates and DOM updates |
| `framework` | Router, transports, Vite plugins, and the demo application |
| `node-adapter` | Node.js server |
| `auth` | Sessions, passwords, OAuth, passkeys, authorization |
| `database` | ORM, migrations and seeders for D1, Turso, PostgreSQL, MySQL and RomeDB |
| `romedb` | RomeDB bindings for Workers and Node.js |
| `cossack` | The CLI, and the Vite preset `cossack/vite` |
| `scaffold` | Recipes that create projects and add features |
| `ui` | UI components |
| `studio` | Local database inspector |
| `dashboard` | Sign-in pages and dashboard, served from the package |
| `cms` | CMS on RomeDB, served from the package |
| `typescript-plugin` | Diagnostics and completions for `html` templates |

### Dashboard and CMS
A project mounts the pages of these packages and does not copy them (`specs/package-routes.md`).

- Edit the sign-in pages and the dashboard in `packages/dashboard/app/src`. In `packages/dashboard`, `pnpm sync` writes the rest of `packages/dashboard/app`. In `packages/cms`, it copies the dashboard shell. Do not edit the written files.
- Edit the CMS pages in `packages/cms/app/src`.
- In both folders, import a file two or more directories away as `#app/<path>`, not `../../`.
- Served code reaches a project only through the `@/` imports listed in `cossack.host` of `package.json`.
- Read `specs/dashboard-package.md`, `specs/dashboard-tenants.md`, `specs/cms-package-app.md` and `specs/cms-served-app.md`.

## Commands

| Command | Use |
| --- | --- |
| `pnpm build` | Build the packages. Do this first |
| `pnpm dev` | Run the demo application |
| `pnpm dev:dashboard`, `pnpm dev:cms` | Run the dashboard or the CMS from the workspace |
| `pnpm test:unit` | Unit tests |
| `pnpm test:e2e` | End-to-end tests |
| `pnpm test:cms:packed` | Build a CMS app from packed tarballs. Run it after you change dependencies or entry points of a package |
| `pnpm api:check` | Compare the public API with `api/`. If a change is intended, run `pnpm api:update` and commit `api/` |
| `pnpm test:upgrade` | Upgrade projects of the last published release to this workspace. Run it after you change the upgrade, the scaffold or `src/tables` in `database` |
| `pnpm test:databases` | Live PostgreSQL, MySQL and RomeDB suites |

- Run CLI integration tests through pnpm: `pnpm --filter cossack run test:integration tests/<file>`. Do not run them with vitest directly. Generated test apps can then corrupt the `node_modules` of the repository.
- Run `pnpm test:databases` after a change to `database`, `studio`, `romedb` or `cms`. The CI job `romedb-live` also runs it. It needs Docker, or `COSSACK_TEST_POSTGRES_URL` and `COSSACK_TEST_MYSQL_URL`. The RomeDB suites need RomeDB 0.2.14 or later in `COSSACK_TEST_ROMEDB_BIN` or on `PATH`.

## Security
`packages/framework/src/vite-security-plugin.ts` removes server-only code from client bundles.

## Cloudflare docs
Use the Cloudflare skills and MCP server first. Then use https://developers.cloudflare.com/llms.txt, or `https://developers.cloudflare.com/<product>/llms.txt` for `workers`, `agents`, `r2` and `d1`.
