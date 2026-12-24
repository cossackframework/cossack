# {{ projectName }}

A [Cossack](https://cossack.dev/docs) application.

## Start

```sh
pnpm install
<!-- @cossack:migrate -->
pnpm migrate
<!-- /@cossack:migrate -->
pnpm dev
```

The application is at the address that `dev` prints. With npm, use `npm install` and `npm run <script>`.

<!-- @cossack:node -->
Settings are in `.env`. `.env.example` lists them.
<!-- /@cossack:node -->
<!-- @cossack:cloudflare -->
Local secrets are in `.dev.vars`.
<!-- /@cossack:cloudflare -->
<!-- @cossack:d1 -->
`pnpm dev` applies pending migrations to the local D1 database. Run `pnpm migrate`
to apply them without starting the server.
<!-- /@cossack:d1 -->

## Scripts

| Script | Use |
| --- | --- |
| `dev` | Start the development server |
| `test` | Run the tests in `src/**/*.test.ts` |
| `typecheck` | Check the types |
| `build` | Build for production |
<!-- @cossack:node -->
| `start` | Start the production build |
<!-- /@cossack:node -->
<!-- @cossack:cloudflare -->
| `deploy` | Build and deploy to Cloudflare |
<!-- /@cossack:cloudflare -->
<!-- @cossack:database -->
| `migrate` | Apply the database migrations |
<!-- /@cossack:database -->
| `format` | Format the code |

## Folders

| Path | Content |
| --- | --- |
| `src/pages` | Pages. `src/pages/about/index.ts` is `/about` |
| `src/config` | Configuration, read with `config()` |
| `src/tests` | Tests |
| `src/index.ts` | Server entry |
| `src/root.ts` | HTML document |
<!-- @cossack:database -->
| `src/models` | Database models |
| `src/migrations` | Database migrations |
<!-- /@cossack:database -->
| `public` | Static files |

Create files with `pnpm cossack generate page about`. `pnpm cossack --help` lists the commands.

<!-- @cossack:auth -->
The sign-in pages are served from a package, so they are not in `src/pages`.

<!-- /@cossack:auth -->
## Deploy

<!-- @cossack:node -->
Run `pnpm build`, then `pnpm start` on the server. Set `APP_ENV=production`, `APP_URL` and a private `APP_SECRET` there.
<!-- /@cossack:node -->
<!-- @cossack:cloudflare -->
Set `APP_URL` to the address of the application, then run `pnpm run deploy`.
<!-- /@cossack:cloudflare -->
<!-- @cossack:database -->
Apply the migrations to the production database before you start the new version.
<!-- /@cossack:database -->
See [Deployment](https://cossack.dev/docs/deployment).

<!-- @cossack:cms -->
## CMS

The content is in RomeDB.
<!-- @cossack:cloudflare -->
`pnpm dev` starts a local RomeDB service, so the `romedb` program must be on your
PATH. For a deployed Worker, set `ROMEDB_URL` and the `ROMEDB_TOKEN` secret of
RomeDB Cloud (see `.dev.vars.example`).
<!-- /@cossack:cloudflare -->
<!-- @cossack:node -->
The database is the file in `ROMEDB_URL` in `.env`. To use a RomeDB service or
RomeDB Cloud, set `ROMEDB_URL` to its address and `ROMEDB_TOKEN` to its token.
<!-- /@cossack:node -->

On the first run, open `/auth/setup`, enter the `CMS_SETUP_CODE` from your
environment file and create the administrator. The dashboard is at `/dashboard`.
Read the [CMS guide](https://cossack.dev/docs/cms).

<!-- /@cossack:cms -->
<!-- @cossack:cloudflare-database -->
## Cloudflare database setup

<!-- /@cossack:cloudflare-database -->
<!-- @cossack:d1 -->
Local development needs no setup. Cloudflare requires both `database_name` and
`database_id` for a remote binding. This command creates the remote database and
writes its ID to `wrangler.jsonc`. Replace `my-cossack-app` with your project name:

```sh
pnpm exec wrangler d1 create my-cossack-app-db --update-config --binding DB
```

For a named Wrangler environment, add `--env <ENV>`. To use an existing database,
run `pnpm exec wrangler d1 list` and copy its name and ID into `wrangler.jsonc`.
<!-- /@cossack:d1 -->
<!-- @cossack:hyperdrive -->
Create a Hyperdrive configuration for your PostgreSQL or MySQL database in the
Cloudflare dashboard or with Wrangler. Then replace the all-zero `id` in
`wrangler.jsonc` with its ID. The Worker only needs the opaque configuration ID.
Do not put the connection string or credentials in source-controlled files.
<!-- /@cossack:hyperdrive -->
