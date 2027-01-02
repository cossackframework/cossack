---
title: "Cossack CLI"
description: "Create and manage Cossack projects with the cossack command-line interface."
---

# Cossack CLI

The `cossack` command creates projects, generates files, runs the development server and builds, applies migrations, adds features and updates dependencies.

```bash
npx cossack create my-app
pnpm add -g cossack        # optional: install it globally
```

`cossack --help` lists every command, and `cossack <command> --help` lists the options of one command. `cossack <plugin>:<command>` runs a [plugin command](#cossack-add-plugin).

## Global options

Commands accept these options where they apply:

| Option | Description |
| --- | --- |
| `--force` | Overwrite existing files or skip confirmation. |
| `--dry-run` | Show the planned changes without writing them. |
| `--json` | Print a machine-readable result and never prompt. |
| `--yes` | Apply changes without confirmation. |
| `--help`, `-h` | Show help. |
| `--version` | Print the CLI version. |

Each command and option has one name. A removed name stops with `COSSACK_NAME_REMOVED`, and the message shows what to write.

## JSON output

With `--json`, a command prints one JSON object to stdout:

```json
{ "schemaVersion": 1, "command": "generate", "ok": true,
  "data": { "effects": [{ "action": "planned", "path": "src/components/X.ts" }] },
  "diagnostics": [] }
```

- A failure has `ok: false`, a nonzero exit code, and `diagnostics` with stable codes such as `COSSACK_OPTION_UNKNOWN`, `COSSACK_ARGUMENT_MISSING` or `COSSACK_FILE_EXISTS`.
- `dev`, `start` and `studio` run until you stop them with SIGINT or SIGTERM. They print one JSON object per line, with `data.event` set to `started` (`ready` for Studio), `stopped` or `failed`. `started` means that the process exists, not that it accepts requests.
- Raw logs of tools and the project are left out, because they can contain credentials. To see them, run the command without `--json`.
- A command fails with `COSSACK_COMMAND_TIMEOUT` after 300000 ms. To change the limit, set `COSSACK_COMMAND_TIMEOUT_MS` to a value from 1 to 86400000.

## Exit codes

`0` is success, `1` is failure, and `130` means that a prompt was canceled or the command was interrupted.

## Project lifecycle

### `cossack create <name>`

Create a project in a new directory. In a terminal, the command asks for the choices that you do not pass as options.

```bash
cossack create my-app
cossack create my-app --adapter node --preset full-stack
cossack create my-app --adapter cloudflare --preset minimal --features database
```

The name also becomes the package name and the Worker name. Use 1 to 63 lowercase letters, digits and dashes, and start and end with a letter or digit. Names of Node.js built-in modules, such as `http`, are refused.

| Option | Description |
| --- | --- |
| `--adapter <cloudflare\|node>` | Runtime (default: `cloudflare`). |
| `--preset <minimal\|database\|auth\|full-stack>` | Application preset (default: `full-stack`, or `minimal` with `--features cms`). |
| `--features <list>` | Features to add to the preset, comma separated (see [`cossack add`](#cossack-add-feature)). |
| `--database <provider>` | On Cloudflare: `d1`, `hyperdrive-postgres` or `hyperdrive-mysql`. On Node: `sqlite`, `postgres` or `mysql`. On both: `turso` or `romedb`. Default: `d1` on Cloudflare, `sqlite` on Node, `romedb` with `cms`. |
| `--auth-methods <list>` | `credentials`, `magic-link` and `oauth`, in any mix (default: `credentials,magic-link`). |
| `--oauth <list>` | OAuth providers: `github`, `google`, `gitlab`, `facebook`, `microsoft`. |
| `--theme <name>` | UI theme: `default`, `neutral`, `zinc`, `stone`, `gray`, `slate`, `blue`, `green` or `red`. |
| `--dashboard-features <list>` | Dashboard modules: `users`, `sessions`, `settings`, `roles` (default: all). |
| `--package-manager <npm\|pnpm\|yarn\|bun>` | Package manager for the printed next steps (default: the one that ran the CLI). |

The choices are recorded in `package.json#cossack`, where `add`, `remove`, `adapter` and `upgrade` read them.

### `cossack dev`

Start the Vite development server. `--mode <name>` selects the mode (default: `development`). Other arguments go to Vite.

### `cossack build`

Run the production build (`vite build`). It builds the browser and the server code, and also pre-renders [static pages](./static-site-generation.md). `--mode <name>` selects the mode (default: `production`). Other arguments go to Vite. The command also enforces [build budgets](./build-budgets.md) if `package.json` declares them.

### `cossack start`

Start the built server: `vite preview` on Cloudflare, or `node dist/server/index.js` on Node.js. Extra arguments go to that command.

### `cossack deploy`

Build and deploy a Cloudflare application with the project's `cf` CLI. See [Deployment](./deployment.md).

```sh
cossack deploy --mode staging
cossack deploy --mode staging --dry-run --json
```

It keeps the client files of earlier builds [for a day](./deployment.md#browser-tabs-that-are-open-during-a-deployment). `--no-previous-files` removes them at once.

A dry run writes the build, but uploads nothing. It does not make sure that the remote secrets exist.

### `cossack preview`

Deploy and remove an isolated [Cloudflare preview](./cloudflare-previews.md).

```sh
cossack preview create --account <ID> --name pr-42 [--secrets-file preview-secrets.json] [--dry-run]
cossack preview cleanup
```

### `cossack resources plan`

List the Cloudflare bindings and what each one needs before a deployment. `--verify` looks them up in your account. See [Cloudflare Resources](./cloudflare-resources.md).

```sh
cossack resources plan --mode staging --verify
```

### `cossack adapter <node|cloudflare>`

Switch the project to the other runtime. Your features and unrelated edits stay.

```bash
cossack adapter node --database=sqlite
cossack adapter cloudflare --database=turso --dry-run
```

| Option | Description |
| --- | --- |
| `--database <provider>` | A provider that the new runtime supports. Without prompts, it is required if the current provider does not work on that runtime. |
| `--yes` | Apply without confirmation. |
| `--dry-run` | List the changes without writing them. |
| `--force` | Replace or delete conflicting files that belong to the runtime or the provider. |

Known application, OAuth and Turso values are copied between `.env` and `.dev.vars`. Existing values win.

The command does not move database data. After the switch, install the dependencies, configure the provider, and run `cossack migration up`.

## Code generation

### `cossack generate`

```bash
cossack generate <type> <name> [options]
```

| Type | Target |
| --- | --- |
| `page` | `src/pages/<name>/index.ts` |
| `layout` | `src/pages/<segments>/<leaf>/layout.ts` |
| `component` | `src/components/<Name>.ts` |
| `middleware` | `src/middlewares/<name>.ts` |
| `service` | `src/services/<Name>Service.ts` |
| `model` | `src/models/<Name>.ts`, and its entry in `src/models/index.ts` |
| `migration` | `src/migrations/<timestamp>_<name>.ts` |
| `seeder` | `src/seeders/<name>.ts` |
| `plugin` | `src/plugins/<name>/`: a [CMS plugin](./cms/plugins.md) with records, a dashboard page, a block and a hook |
| `theme` | `src/plugins/<name>/`: a [CMS theme](./cms/themes.md) that extends `default-theme` |

Page options:

| Option | Description |
| --- | --- |
| `--head` | Add a `head()` method. The title and description default to the page name in title case. |
| `--title <string>` | Set the `<title>` and the `<h1>`. Implies `--head`. |
| `--description <string>` | Set the description. Implies `--head`. |
| `--no-index` | Markdown pages: write `src/pages/<name>.md` instead of a folder with `index.md`. The route is the same. |

Plugin and theme options:

| Option | Description |
| --- | --- |
| `--package` | Write an npm package in `./<name>/` instead. It does not need a project. |
| `--extends <theme>` | Themes: the parent theme. |
| `--standalone` | Themes: write a full theme without a parent. |

```bash
cossack generate page dashboard --title "Dashboard" --description "Overview of your account"
cossack generate page hello.md --no-index         # src/pages/hello.md
cossack generate page /blog/hello-world.md        # src/pages/blog/hello-world/index.md
cossack generate layout admin/dashboard           # src/pages/admin/dashboard/layout.ts
cossack generate component UserCard
cossack generate migration create_posts
cossack generate plugin support-desk
```

### `cossack delete`

Delete a generated page, component, layout, middleware or service, and its directory if it becomes empty.

```bash
cossack delete page dashboard
```

## Features

### `cossack add <feature>`

Add a working feature: its dependencies, its files and its wiring. The command adds missing prerequisites first. Run `pnpm install` afterward.

```bash
cossack add dashboard --dry-run
```

| Feature | Also adds |
| --- | --- |
| `ui` | |
| `database` | |
| `studio` | `database` |
| `auth` | `ui`, `database` |
| `dashboard` | `auth` |
| `markdown` | |
| `examples` | `ui`, `markdown` |
| `resource` | |
| `mutation` | |
| `scoped-service` | |
| `protected-route` | `auth` |
| `jobs` | |
| `turnstile` | `ui` |
| `ai` | `ui` |
| `schedules` | `jobs` |
| `notifications` | `jobs` |
| `workflows` | |
| `cms` | `ui`, `auth`, `dashboard`, `markdown` |

If you edited a file that the feature changes, the command merges both changes. It stops if both changed the same lines, unless you pass `--force`. If `package.json#cossack` does not record the runtime, pass `--runtime <cloudflare|node>`.

`cossack add ui <component>` copies one UI component, such as `button` or `table`, into `src/components/ui/`.

#### `cossack add database`

Add the [database](./database.md) package, `orm.config.ts`, migrations, seeders and the binding of the provider. `--database <provider>` selects the provider.

#### `cossack add auth`

Add sign-in with sessions, password reset and two-step sign-in. It accepts `--auth-methods`, `--oauth` and `--database`, as `cossack create` does.

```bash
cossack add auth --auth-methods credentials,oauth --oauth github,google
```

The sign-in pages are served from `@cossackframework/dashboard`. Your project gets `src/dashboard.config.ts`, the models and migrations, and `...authMiddlewares` in `src/bootstrap/middlewares.ts`. To change one page, copy it with `cossack eject dashboard /auth/login`. See [Authentication](./authentication.md) and [Social Login](./oauth.md).

#### `cossack add dashboard`

Add the dashboard with every module, or select modules with `--features`:

```bash
cossack add dashboard --features users,sessions
```

Put your own screens in `src/pages/dashboard/`. The dashboard layout wraps them, but you must guard them yourself. List their links in `src/dashboard.config.ts`:

```ts
import { ChartIconLine } from '@cossackframework/solar-icons/chart';

export const dashboard: DashboardConfig = {
  modules: ['users', 'sessions', 'settings', 'roles'],
  navigation: [
    // Any signed-in user sees it. `authorization: 'admin'` or `{ permission }` narrows it.
    { id: 'reports', label: 'Reports', href: '/dashboard/reports', icon: { line: ChartIcon },
      children: [{ label: 'Weekly', href: '/dashboard/reports/weekly' }] },
    // Inside the Users group, after its own links.
    { id: 'invites', label: 'Invitations', href: '/dashboard/invites', parent: 'users', authorization: 'admin' },
  ],
};
```

If your application has another user store, build your own layout with `DashboardShell` from `@cossackframework/ui/blocks`.

#### `cossack add cms`

Add the [CMS](./cms/index.md), which stores its content and accounts in RomeDB.

```bash
cossack add cms
pnpm dev
```

- The first visit to `/auth/setup` applies the schema and creates the administrator. It asks for `CMS_SETUP_CODE`.
- `ROMEDB_URL` names the database. On Node the default is the file `storage/romedb/app.romedb`. On Workers, `pnpm dev` starts `romedb serve`, and production uses RomeDB Cloud with `ROMEDB_TOKEN`.
- The database provider must be `romedb`. If the project uses another one, create a new project with `--features cms`.
- The CMS cannot be combined with `examples`. Run `cossack remove examples` first.
- Email and password sign-in is always on. `--auth-methods credentials,oauth --oauth github` adds OAuth providers.

#### `cossack add plugin`

Copy a CMS plugin into `src/plugins/<name>/`. The source is a directory, a tarball or an npm package.

```bash
cossack add plugin ./support-desk-1.0.0.tgz
CMS_PASSWORD=… cossack support-desk:close-all --email admin@example.com
```

| Option | Description |
| --- | --- |
| `--allow-unrestricted` | Accept a plugin that asks for unrestricted access. Without a terminal, it is required for such a plugin. |
| `--in-app` | On Cloudflare, run the plugin in the application instead of in an isolated Worker. |

A plugin with unrestricted access can do anything in the application, so accept it only if you trust its author. Isolated plugins need Workers Paid. See [Where server code runs](./cms/plugins.md#where-server-code-runs).

### `cossack remove <feature>`

Remove a feature, the features that depend on it, and the prerequisites that nothing else needs.

```bash
cossack remove database --dry-run
```

### `cossack plugins <list|search|check|upgrade|remove> [name]`

Manage the [plugins](./cms/plugins.md#commands) in `src/plugins/`:

- `list` shows the plugins and where each one runs.
- `search [words]` finds plugins on npm. A plugin has the keyword `cossack-plugin`, and a theme also `cossack-theme`.
- `check [name]` runs the policy checks that a build also runs.
- `upgrade <name>` copies the plugin again from its recorded source or from `--source`. Your edits stay. If the new version changes a file that you edited, the command reports a conflict unless you pass `--force`. It also accepts `--in-app` and `--allow-unrestricted`.
- `remove <name>` deletes the files that you did not edit.

## CMS management

### `cossack cms <command>`

Manage a running CMS site through its API, as a signed-in user:

```bash
cossack cms login --url https://example.com
cossack cms entries list posts --status draft --json
cossack cms types                     # src/cms-types.d.ts with your record types
cossack cms entries create posts --set title="Hello" --data @body.json
cossack cms entries publish posts <id> --at 2026-12-01T09:00:00Z
cossack cms password reset --email you@example.com   # needs CMS_RECOVERY_CODE, no sign-in
```

`login` stores an application password in `~/.config/cossack/cms-logins.json`. In CI, set `COSSACK_CMS_URL`, `COSSACK_CMS_TOKEN` and `COSSACK_CMS_SITE` instead. Deletes need `--yes`. `cossack cms --help` lists every command, and [Management API, CLI and MCP](./cms/api.md) describes them.

## Localization

### `cossack lang`

Manage the translation catalogs in `src/lang/`. See [Localization](./localization.md).

```bash
cossack lang publish          # Write a starter catalog, and set up root.ts and APP_LOCALE
cossack lang add fr           # Add a French catalog with the English keys
cossack lang extract          # List static __() calls and unresolved keys
cossack lang check            # Check catalogs, placeholders and source calls
cossack lang types            # Generate .cossack/translations.d.ts
```

`lang publish` writes `en.json`, or the locale that `--locale <code>` names. It does not scan your source files.

## Database lifecycle

### `cossack migration`

```bash
cossack migration up
cossack migration status --mode staging --target remote
cossack migration up --tenants   # Then the same on every tenant's database
```

| Subcommand | Description |
| --- | --- |
| `generate <name>` | Generate a migration from the changes in the models (`--output <path>`, `--allow-destructive`). |
| `snapshot` | Record the current models as the baseline for `generate` (`--force` replaces it). |
| `squash <name>` | Generate one migration from the current models (`--output <path>`). `--prune` replaces the existing migration files. |
| `up` | Apply all pending migrations. |
| `down` | Revert the most recent migration. |
| `status` | List the migrations, and those whose checksum changed. |
| `rehash <name...>` | Accept the current checksums without running migrations. |
| `check` | Fail unless all migrations are applied and the checksums match. |
| `baseline` | Record an existing schema that matches the models. |
| `plan` | Show the pending SQL (`--direction up\|down`, default `up`). |

`up`, `status`, `check` and `rehash` accept `--tenants`. The database commands share these options:

| Option | Description |
| --- | --- |
| `--config <path>` | ORM configuration (default: `orm.config.ts`). |
| `--mode <name>` | Mode that `cloudflare.config.ts` receives. |
| `--target <local\|remote>` | Which database to use (default: local). |
| `--dry-run` | Show the SQL or files without applying them. |

See [Migrations](./migrations.md).

### `cossack seeder`

Run the [seeders](./seeders.md) that `orm.config.ts` registers.

```bash
cossack seeder list
cossack seeder run --only users,posts
```

### `cossack schema <inspect|pull|diff|check>`

Compare the database with the models:

- `inspect` prints the schema of the database.
- `pull` writes models from the database (`--output`, `--force`).
- `diff` prints the differences.
- `check` fails if there are differences.

`--allow-destructive` accepts drops in `diff` and `check`.

### `cossack studio`

Open [Studio](./studio.md), a database inspector in the browser. It needs `cossack add studio`.

| Option | Description |
| --- | --- |
| `--port <number>` | Local port (default: `4983`). |
| `--driver <name>` | `d1`, `sqlite`, `turso`, `postgres`, `mysql`, `hyperdrive-postgres` or `hyperdrive-mysql`, if detection fails. |
| `--target <local\|remote>` | Which database to open (default: local). Remote is for D1. |
| `--database <binding>` | The D1 binding or database name. |
| `--mode <name>` | Mode that `cloudflare.config.ts` receives. |
| `--no-open` | Do not open the browser. |
| `--timeout <ms>` | Startup limit with `--json` (default: `30000`, at most `300000`). |
| `--dry-run` | Print the resolved options without starting Studio. |

## Image optimization

### `cossack image optimize`

Find [`Image()`](./images.md) calls in `src/` and write resized copies of the local images next to the originals in `public/`. Use it on hosts without an image service. It needs ImageMagick (`brew install imagemagick`, `apt-get install imagemagick` or `choco install imagemagick`).

```bash
cossack image optimize --format avif --quality 85
```

| Option | Description |
| --- | --- |
| `--format <webp\|avif>` | Output format (default: `webp`). |
| `--quality <0-100>` | Output quality (default: `80`). |
| `--dry-run` | List the images without writing them. |

Calls without a `width` are skipped. `Image({ src: '/img/hero.png', width: 800 })` gives `public/img/hero-800.webp`. With `height: 600`, the name is `hero-800x600.webp`.

## Inspection

### `cossack routes`

List the pages, layouts and API routes, including those of mounted packages. `cossack routes --generate` writes `.cossack/routes.ts` for [typed URLs](./routing.md#typed-urls).

| Option | Description |
| --- | --- |
| `--verbose` | Add route details. |
| `--json` | Return each route in a short form: address, file, methods and layouts. The routes of your project come first. |
| `--json --full` | Return every detail of the routes, and the route IDs. For one route, use [`cossack inspect routes <route>`](#cossack-inspect). |
| `--mode <name>` | Mode that `cloudflare.config.ts` receives. |
| `--markdown` | Include Markdown routes if the project does not record the `markdown` feature. |

### `cossack check`

Check the whole project. Run it after each change and in CI. It does not run your application or connect to a server.

```bash
cossack check
```

It finds type errors, wrong [templates](./template.md#template-checks), server code that would reach the browser, server methods that take arguments without a [schema](./validation.md), names in `@Optimistic()` and `track` that do not exist, conflicts between routes, links to pages that do not exist, images without `alt`, and problems with the cache, translations, schedules, workflows and `cloudflare.config.ts`. An error gives exit code 1. A setting that only a deployment needs is a warning, unless you pass `--mode <name>`. `--verbose` also lists notes about settings that are not in use.

It also warns about code that compiles and then fails or does nothing:

| Code | Problem |
| --- | --- |
| `COSSACK_ENV_IN_BROWSER_CODE` | `render()` or a browser method reads `process.env`. |
| `COSSACK_BROWSER_GLOBAL_ON_SERVER` | A field or `render()` uses `window`, `document` or browser storage, which the server does not have. |
| `COSSACK_FIELD_NOT_STATE` | A method changes a field that `render()` shows, and the field has no `@State()`. |
| `COSSACK_STATE_MUTATED_IN_PLACE` | A method changes a list or an object inside a `@State()` field, and does not assign a new value. |
| `COSSACK_INIT_LOADS_DATA` | `init()` only fills state that nothing else changes. Use [`server$`](./server-functions.md). |

It also reports code of an earlier version, which the build and the server refuse. These are errors:

| Code | Problem |
| --- | --- |
| `COSSACK_PAGE_NOT_A_CLASS` | A page file exports a function that returns a template. |
| `COSSACK_ENDPOINT_FORM` | An [API route](./api-routes.md) is a plain function, a default export or a class, not a handler of `defineApi`. |
| `COSSACK_METHOD_REMOVED` | A class has a lifecycle method that no longer exists: `get()`, `clientInit()` or `loadingTemplate()`. |
| `COSSACK_EXPORT_REMOVED` | The code imports a name that has another name or path now, such as `html` from `@cossackframework/renderer` in place of `@cossackframework/core`, or reads `this.env` in a component or a service. The message shows what to write. |
| `COSSACK_PAGE_FILE_FLAT` | A page is a file such as `about.ts`, not the `index.ts` of a folder. See [Routing](./routing.md). |

With `--json`, `data.checks` has the result of each part, and each problem is a diagnostic with a `code`, a `severity`, a `message` and a `source`.

To run one part, name it: `routes`, `templates`, `cloudflare`, `providers`, `schedules` or `workflows`.

### `cossack inspect`

Print facts about one part of the project. It does not run your application code, so dynamic values are reported as unknown.

```bash
cossack inspect routes /team --verbose
cossack inspect cloudflare --mode staging
```

| Scope | What it covers |
| --- | --- |
| `routes` | Page options, transports, methods, layouts and services. The options of a Markdown page come from its frontmatter. |
| `cloudflare` | `cloudflare.config.ts` for a mode: bindings, required secret names and errors. Values are never printed. |
| `providers` | The [cache](./cache.md) and [rate limiter](./rate-limiting.md) backends. |
| `workflows` | The [workflow](./workflows.md) manifests. |
| `schedules` | The [schedule](./schedules.md) manifests. |

### `cossack docs`

Read the documentation of the installed version, without a network connection.

```bash
cossack docs                          # the pages
cossack docs search upload a file     # the sections that fit the words best
cossack docs forms                    # one page
cossack docs --package @cossackframework/ui --symbols --symbol Button
```

`--package <name> --symbols` lists the exports of a package, and `--symbol <name>` prints the types of one. For a UI component, it prints the props.

### `cossack explain <code>`

Say what an error code of Cossack means and how to fix it. The code is in the log, in the response, or in the output of a command.

```bash
cossack explain COSSACK_VALIDATION_FAILED
```

### `cossack call <path> [method] [arguments]`

Open a page of the running `cossack dev`, and call one of its server methods as the browser does. Each argument is JSON or text.

```bash
cossack call /tasks                   # the status, text and state of the page
cossack call /tasks add Milk          # calls add('Milk')
cossack call /auth/login login '{"email":"ada@example.com","password":"..."}'
```

Later calls keep the cookies, so the last command signs in. `--visitor <name>` keeps the cookies of several people apart. `--url <address>` uses another server. If a call fails, the command also prints the errors of the server log.

### `cossack logs`

Read the last output of `cossack dev`: requests, `console` output of the server, and errors of the server, the build and the browser. `--errors` prints only problems, and `--limit <number>` sets how many entries (default: 50).

### `cossack config`

List the project's [configuration](./config.md) files. `--check --mode <name>` compares their requirements with the variables and bindings in `cloudflare.config.ts`. `--generate` writes `.cossack/config.d.ts`.

### `cossack typecheck`

Write the generated types, and then run `tsc --noEmit`. The types are `.cloudflare/types/index.d.ts` (Cloudflare), `.cossack/routes.ts` and `.cossack/config.d.ts`. If a mounted package needs a change in your files, the command stops first with `COSSACK_PACKAGE_HOST_OUTDATED` and the steps.

With `--json`, each type error is a diagnostic:

```json
{ "code": "TS2322", "severity": "error", "message": "Type 'string' is not assignable to type 'number'.",
  "file": "src/pages/index.ts", "line": 3, "column": 7, "source": "src/pages/index.ts:3:7" }
```

### `cossack specs`

Print a JSON model of the application: routes, classes, methods, services, and the UI tree of each `render()`.

```bash
cossack specs --output app-model.json
cossack specs --schema   # the JSON Schema of the model
```

`@cossackframework/core/app-model` exports the schema, its types and `validateAppModel()`.

### Other commands

| Command | Description |
| --- | --- |
| `cossack traces` | Read the latest [development trace](./development-traces.md), or the one that `--session <uuid>` names. |
| `cossack test-results` | Read the latest [stored test run](./test-results.md), or the one that `--run <uuid>` names. |
| `cossack info` | Print the system and package versions for a bug report. |
| `cossack version` | Print the CLI version. |

## Upgrades

### `cossack upgrade [dir]`

Update the Cossack dependencies and install them. The command keeps your own files, with three exceptions: it replaces a Wrangler configuration file with `cloudflare.config.ts`, it writes the current names of `cossack` commands into the scripts of `package.json`, and it changes the code of a project of 1.0.0-rc.4 or older to the new forms. See [Upgrading](./upgrading.md).

```bash
cossack upgrade --dry-run
cossack upgrade
```

| Option | Description |
| --- | --- |
| `--tag <latest\|next\|<version>>` | Version to upgrade to (default: `latest`). |
| `--dry-run` | Show the plan and write nothing. |
| `--conflicts=markers` | Write git-style conflict markers into a file whose merge conflicts. Without it, the file stays as it is and is listed. |

If the release is newer than the installed CLI, the command fetches the CLI of that release with pnpm and runs its `upgrade`. The fixes of the new release therefore also apply to the upgrade itself. A tag that points to an older release stops with `COSSACK_UPGRADE_OLDER`. To go back, name the exact version.

In a project of 1.0.0-rc.7 or older, the command rewrites the component tags `<${Card} ...>` in `src` to `component(Card, { ... }, children)`. It lists each template that it cannot rewrite, and each value that you must check.

Dependencies change as follows:

- Packages from the project template move to the new release. If you changed the version of one, it stays and is listed. Only `hono` and `@cloudflare/vite-plugin` always move to the major version that Cossack needs.
- Cossack packages that you added, such as `@cossackframework/auth`, move to the same release.
- Other packages that you added stay as they are.
- A package that the template no longer needs is removed, unless a script in `package.json` uses its command.

After the install, the command does these steps:

1. It writes files that a mounted package needs and that your project lacks.
2. It lists the changes that you must make in your own files. Until you make them and set `cossack.template` in `package.json` to the version in the message, the build stops with `COSSACK_PACKAGE_HOST_OUTDATED`.
3. It merges the new version into files from `cossack eject` and into plugins from npm. For a plugin from a folder or a tarball, run `cossack plugins upgrade <name> --source <new source>`.

The exit code is `0` even if there are merge conflicts. While a file still contains conflict markers, the next upgrade stops with `COSSACK_UPGRADE_UNRESOLVED_CONFLICT`.

### `cossack eject <package> <path>`

Copy a file of a mounted package into your project, where it [overrides the original](./routing.md#routes-from-a-package). Prefer a plugin, the configuration or a child theme if one of them can make the change.

```bash
cossack eject cms /search                              # by route
cossack eject cms "src/pages/(site)/search/index.ts"   # by application path
cossack eject cms plugins/default-theme                # a whole plugin
cossack eject --diff "src/pages/(site)/search/index.ts"
cossack eject --restore "src/pages/(site)/search/index.ts"
```

| Option | Description |
| --- | --- |
| `--force` | Replace an existing file. With `--restore`, delete a copy that you edited. |
| `--dry-run` | Show what would be copied or deleted. |
| `--diff` | Show what the package and the project each changed since the copy. |
| `--restore` | Delete the copy, so that the package's file is served again. |

You can eject only pages, layouts, loading states, configuration files and whole plugins. Other files stop with `COSSACK_EJECT_NOT_OVERRIDABLE`.

`cossack upgrade` merges later changes into the copy. `pnpm up` does not, so the development server and the build then name each copy that is out of date.
