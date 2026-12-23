# Cossack Framework

This project uses [Cossack](https://cossack.dev/docs).

## Development

```sh
pnpm install
pnpm dev
```

<!-- @cossack:d1 -->
`pnpm dev` applies pending migrations to the local D1 database. Run `pnpm migrate`
to apply them without starting the server.

<!-- /@cossack:d1 -->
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
