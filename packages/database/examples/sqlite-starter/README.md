# SQLite starter

Two related models, `User` and `Post`, with a migration and a seeder. From
`packages/database`:

```sh
pnpm example:sqlite         # create, migrate, seed and query
pnpm example:sqlite:reset   # the same, after a .backup copy of the old database
```

`example:sqlite` fails if the database exists. To run one step:

```sh
pnpm example:sqlite:create
pnpm example:sqlite:migrate
pnpm example:sqlite:seed
pnpm example:sqlite:query
```

The ORM CLI also works with the example:

```sh
pnpm exec tsx ./src/cli.ts migration status \
  --config ./examples/sqlite-starter/orm.config.ts
```

The example imports the ORM source. In an application, import
`@cossackframework/database` and `@cossackframework/database/node`.
