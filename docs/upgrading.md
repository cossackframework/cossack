---
title: 'Upgrading'
description: 'Update a Cossack project, and the changes that each version needs.'
---

# Upgrading

```bash
pnpm cossack upgrade
```

This updates the Cossack packages. The CMS, the sign-in pages, and the dashboard are part of the packages, so they update with them. See [`cossack upgrade`](/docs/cossack-cli.md#cossack-upgrade-dir) for the options.

## The workflow

1. Make a branch.
2. Run `pnpm cossack upgrade --dry-run` to see the plan, then run it without the flag.
3. Resolve conflicts. Only pages from `cossack eject` and plugins can have them. Edit the file, or run `pnpm cossack upgrade --conflicts=markers` to get conflict markers.
4. Run `cossack migration up` if the project uses the database, then your tests and the build. The build names ejected pages that are behind their package.
5. Back up the database, then deploy.

A CMS project updates its database when the new version starts. An older version refuses the updated database, so to go back, restore the backup together with the old code.

You can also start a CMS upgrade in the dashboard. See [CMS updates](/docs/cms/updates.md).

## What the upgrade changes

- It sets the versions of the Cossack dependencies and the release's keys in `pnpm-workspace.yaml`, and then installs. Cossack packages keep the form of their range: `1.0.0` stays exact, `^1.0.0` stays a range. Other dependencies that you added or pinned stay, except [`hono` and `@cloudflare/vite-plugin`](/docs/cossack-cli.md#cossack-upgrade-dir), which move to the major version that Cossack needs.
- It adds files that a package needs and your project does not have, such as `src/cms.config.ts`. It never replaces a file, except a [Wrangler configuration](#cloudflare-configuration).
- From 1.0.0-rc.4 or older, it changes the code in `src` to the [new forms of components](#components-and-pages). Review these changes with `git diff`. It lists the places that you must change yourself.
- It merges the new version into ejected pages and into plugins from npm. For a plugin from a folder or tarball, run `cossack plugins upgrade <name> --source <new source>`.

Sometimes a release needs a change in your own files. Then the upgrade lists the steps, and the build and `cossack typecheck` fail with `COSSACK_PACKAGE_HOST_OUTDATED` until you make them and set `cossack.template` in `package.json` to the version in the message.

## What to commit

Commit `src/`, `content/`, `public/`, the configuration files, the lockfile, and the `.cossack/` files if the project has them (`scaffold.json`, `plugins.json`, `base/`). The upgrade needs these to merge ejected pages and plugins.

Do not commit `node_modules`, `dist`, `.cloudflare`, `storage/`, `.dev.vars`, or `.env`. The generated `.gitignore` leaves them out.

Posts, media, and settings are in the database and the media storage, not in the repository. Back them up separately: use Tools → Export, the backups of RomeDB Cloud, or a copy of `storage/romedb`.

## Changes per version

### Changes in 1.0.0

#### Account tables

The models and migrations of users, sessions, roles, tenants and the cache are now in `@cossackframework/database/tables`, so later releases can change these tables for you. The database stays as it is.

A project with sign-in or a database needs this change once:

1. In `src/models/index.ts` and `src/migrations/index.ts`, use the lists from [Tables of the framework](/docs/migrations.md#tables-of-the-framework). Keep your own models and migrations in them.
2. Delete `src/models/CacheItem.ts`, the account models, and the migrations `0001_create_users` to `0009_create_tenants`.
3. If you added a column to one of these tables, extend the packaged class. Keep your migration.

Import these models from `@/models` or from the package, not from `@/models/User`.

#### Cloudflare configuration

Cossack now reads `cloudflare.config.ts` and uses the `cf` CLI. It does not read `wrangler.jsonc` any more, and commands then stop with `COSSACK_WRANGLER_CONFIG_UNSUPPORTED`. The new CLI converts the project:

```bash
pnpm dlx cossack@1.0.0-rc.6 upgrade --tag next
```

Use this command and the exact version. For a day after a release, pnpm can run an older version for `cossack@next`. In a project of 1.0.0-rc.2 or older, `pnpm cossack upgrade` installs the packages but leaves `wrangler.jsonc` and your code as they are.

The upgrade writes `cloudflare.config.ts` and deletes `wrangler.jsonc`. In development, `APP_URL` is then `http://localhost:5173`, unless the Wrangler file has environments. It also copies the local data from `.wrangler` to `.cloudflare`, and lists the settings that it could not convert. For `wrangler.toml`, run `npx cf migrate` first.

Then check these changes:

| Before | Now |
| --- | --- |
| Wrangler environments, `--env`, `CLOUDFLARE_ENV` | Modes, `--mode` |
| `CloudflareBindings`, `worker-configuration.d.ts` | `Env`, `.cloudflare/types/index.d.ts`. The upgrade changes the names in `src`. |
| `dist/client` and `dist/ssr` on Cloudflare | `.cloudflare/output` |
| A value in `.dev.vars` that is not a declared secret | [A value per mode](./environment.md#local-values) in `cloudflare.config.ts` |
| `wrangler secret put` | [`cf workers secrets update`](./deployment.md#variables-and-secrets) |
| `cossack resources apply`, `--select` | `cossack deploy` creates missing D1, KV, R2 and queue resources. For others, edit `cloudflare.config.ts`. |
| `cossack preview inspect`, `previews` in `wrangler.jsonc` | [`isPreview`](./cloudflare-previews.md#use-other-resources) in `cloudflare.config.ts` |
| `configPath` in `cossackApp()`, `ssg` and `budgets` | Removed. The file is always `cloudflare.config.ts` in the project root. |
| An object in `cloudflare.config` of `cossackApp()` | A function that gets the configuration and returns the one to use |
| `configPath` in `cossack.auxiliaryBuildBudgets` | `worker`, the name of the Worker |
| The `~` import alias | `@` |
| `environment` in `ORMToolingContext`, in Studio and in `--json` results | `mode` |
| `configPath` and `wrangler` in `createD1ToolingAdapter()` | Removed |

Sign in again with `pnpm exec cf auth login`. A Wrangler login does not work for `cf`. In CI, `CLOUDFLARE_API_TOKEN` still works.

#### Hono 5

Cossack now needs Hono 5 and does not work with Hono 4. `cossack upgrade` changes the version in `package.json`, also if you pinned Hono 4. If you installed other packages for Hono, update them to versions that support Hono 5.

Change your code only if it uses one of these:

| Before | Now |
| --- | --- |
| `await c.req.json()` has the type `any` | It is `unknown`. Give the type, `c.req.json<{ name: string }>()`, or validate the value. |
| Values of `c.req.query()` and `c.req.queries()` without a key | They can be `undefined` in TypeScript. |
| `c.json(undefined)` sends an empty body | It throws. Use `c.body(null, 204)`. |
| Signed cookies from `setSignedCookie()` | The old ones are not valid any more. `cookie().getSigned()` returns `undefined` for them, so set them again. |
| `c.req.routePath`, `c.req.matchedRoutes` | `routePath(c)`, `matchedRoutes(c)` from `hono/route` |
| `app.mount()` | `mount()` from `hono/mount` |
| `hono/bun`, `hono/cloudflare-workers`, `hono/deno` and other runtime imports | The package with the same name, such as `@hono/bun` |

For the full list, see the [Hono migration guide](https://github.com/honojs/hono/blob/main/docs/MIGRATION.md).

#### Components and pages

`cossack upgrade` makes the changes in this table that say "The upgrade".

| Before | Now |
| --- | --- |
| `Cossack<Env, Options>`, `CossackService<Env>` | `Cossack<Props>` and `CossackService`. The type parameter is the type of `this.props`. The upgrade removes the old types. `declare props` still works. |
| An event handler without a decorator ran on the server | It needs `@Server()` or `@Client()`. The upgrade adds `@Server()` and lists the methods. |
| `constructor(private audit: AuditService)` in a component or service | `@Inject(AuditService) private audit!: AuditService`. A layout must declare the service. The upgrade changes simple constructors and lists the others. |
| `@Service({ scope })`, `DIContainer`, `getContainer()`, `getServiceMetadata()` | Removed. Declare the service in a layout, or export a function from a module. |
| `scope.resolveDeclared(Service)` | `scope.resolve(Service)` |
| `emitDecoratorMetadata` in `tsconfig.json` | Not needed. The upgrade removes it. |
| `@Column()` and `@PrimaryColumn()` take the type from TypeScript | Name the type, `@Column("varchar")` or `@Column({ type: "varchar", unique: true })`. The upgrade adds it. The columns in the database stay the same. |
| `transport: 'durable-object'` | `transport: 'websocket'`, for pages, layouts and components, on every runtime. The upgrade changes it. The cache and rate limit drivers keep the name `durable-object`. |
| `@Computed()` | Removed. It did not cache. A plain getter does the same. The upgrade removes it. |
| `@On('mount')`, `@On('navigate-complete')` | `onMount()` and `onNavigateComplete(pathname)`. The upgrade calls the old methods from the hook. If a class and its base class both had such methods, call `super.onMount()`. |
| `this._pendingNavigation` | `this.navigationPending`, a boolean. The upgrade changes it. |
| The type of `this.env` in each class | [One type for the project](./environment.md#types) in `src/env.d.ts`. The upgrade writes the file if your code used `Env`. |
| `Cossack<any, { Resources: 'users' }>` | Nothing to declare. `refresh$('users')` and the other methods check the name against the public fields, so a `private` or `protected` `server$` field is a type error there. The upgrade removes the option. |
| A prop also set the field with the same name, so `component(Counter, { count: 5 })` changed `this.count` | A prop is only in `this.props`. Read `this.props.count`. To start a field with it, set the field in `onMount()` or read the prop in `render()`. |
| `this.redirect()` in `init()` or `get()` sent the page with status 200 | It redirects, and the page does not render. A `Response` that `init()` returns is sent too. |
| `init()` of a static page (`ssg`) could redirect without an effect | The build fails. Remove `ssg` or the redirect. |
| A `server$` field in a child component was empty in the HTML, and the browser loaded it again | The server waits for it. If it fails, the server shows the error page. |

#### Calls and state

| Before | Now |
| --- | --- |
| A `Date` in state, arguments, results and `server$` data arrived as a string | It arrives as a `Date`. `Map`, `Set` and `bigint` also work. Remove `new Date(value)` around strings that are now dates, and change types from `string` to `Date`. API routes (`c.json()`) still send strings. |
| A state field that a method set to `undefined` kept its old value in the browser | It is cleared. |
| An `undefined` argument arrived as `null` | It arrives as `undefined`, so `.optional()` accepts it. If a method compares an argument with `null`, use `== null`. |
| The reply of a call had all public state | It has only the fields that changed. This matters only to code that reads `/crpc` replies itself. |
| An object could have a field named `$cossack` | The name is reserved, and the call fails. |
| A redirect in a server method loaded the new page from the start | The page changes without a reload, as with a link. Layouts stay, and so does code that runs once per load. To load it from the start, set `window.location.href` in a client method. |
| Flash data could be read once on Cloudflare, through a Durable Object | The browser deletes the cookie after the next page. No Durable Object is used. |
| A state change in a page also rendered its layouts and the app component | Only the page renders. If a layout shows a value of the page, share it with a [store](./reactive-store.md) or a [service](./services.md). |
| A hidden tab kept its SSE connection | It disconnects after five minutes, and connects again when the visitor returns. See [SSE](./sse.md#cloudflare-setup). |

New: [`@State({ locked: true })`](./states.md#lock-values-that-the-browser-must-not-change) keeps a visitor from changing a value that your methods trust, such as a record ID.

#### Smaller public API

`@cossackframework/core`, `@cossackframework/cms` and `@cossackframework/cms/server` export only the names that projects use. The other names moved to `@cossackframework/core/internal`, `@cossackframework/cms/internal` and `@cossackframework/cms/server/internal`. An import from there works, but it can break in any release. `cossack typecheck` shows each name that is missing.

#### Forms and validation

[`createForm()`](./forms.md) replaces the old form tools, and one [schema](./validation.md) replaces the rule objects. `cossack upgrade` lists the files that you must change. It replaces `src/pages/(public)/contact.ts` of a new project if you did not edit it.

| Before | Now |
| --- | --- |
| `@Validate({ rules })`, `storeRules()`, `validateProperty()`, `validateAll()`, `getError()`, `hasError()`, `clearErrors()` | `form = createForm(this, schema, { values, action: this.save })`, then `form.field('email')` |
| `createFormController()`, `createFormBindings()`, `createUiFormBindings()`, the `bindings` prop of `Form` | `createForm()`. With UI components, pass `form.field('email')` to the `field` prop of `Field`. |
| `getFormData({ rules, flash })` | `getFormData(schema)`. It writes no flash data. Return `this.form.post()` from `post()`, or call `flash()` and `flashInput()` yourself. |
| `validateObject()`, `validateValue()`, `validateValueAsync()` | `validate(schema, value)` |
| `customAsync` rules | `.refine()` in the schema of the server method, or `throw new ActionValidationError({ code: 'Invalid code' })` in the method |
| `error.fieldErrors` as nested objects, `{ address: { city: '…' } }` | One level with paths, `{ 'address.city': '…' }`. The same is true for `ActionValidationError` and `defineApi()`. |
| `schema: { parse }` in jobs, notifications and workflows | A schema from `input`, or another [Standard Schema](https://standardschema.dev) |

The sign-in and dashboard pages of the package use `createForm()` too. A refused sign-in now answers status 400 with the message in `error`. This matters only to code that calls these pages itself.

#### Workers Cache for CMS pages

On Cloudflare Workers, new CMS projects hold the pages of visitors in [Workers Cache](/docs/cms/cache.md#cloudflare-workers). A cache rule of the zone does nothing for a Worker. Your project works without this change, but then each page view runs the Worker and reads the database.

Read about the cost there first. Then make these changes yourself, because `cossack upgrade` does not edit the two files:

1. In `src/index.ts`, import `cmsFetch` and `cmsPages` from `@cossackframework/cms/app/cms/worker`. Add `export const CmsPages = cmsPages(app.fetch);` and change `fetch: app.fetch` to `fetch: cmsFetch(app.fetch)`.
2. In `cloudflare.config.ts`, add `CmsPages: exports.worker({ cache: { enabled: true } })` to `exports`.
3. Delete the cache rule of the zone. Remove `CLOUDFLARE_API_TOKEN` too, if only the CMS used it.

#### CMS in code

The methods of `cms` are now in groups. Run `cossack typecheck` to find the old names in your code and plugins. `cms.resource()`, `cms.batch()`, `cms.status()` and `cms.ready()` stay.

| Before | Now |
| --- | --- |
| `cms.collections()`, `collection(name)`, `saveCollection()`, `deleteCollection()`, `archiveUrl()` | `cms.collections.all()`, `.get(name)`, `.save()`, `.delete()`, `.archiveUrl()` |
| `cms.entryUrls()`, `translations()`, `translationsOf()`, `translateEntry()`, `sitemapEntries()`, `runSchedule()` | `cms.entries.urls()`, `.translations()`, `.translationsOf()`, `.translate()`, `.sitemap()`, `.runSchedule()` |
| `cms.languages()`, `saveLanguages()`, `localePrefix()` | `cms.languages.get()`, `.save()`, `.prefix()` |
| `cms.themes()`, `availableThemes()`, `activeTheme()`, `activateTheme()`, `menuLocations()`, `areaLocations()` | `cms.themes.all()`, `.available()`, `.active()`, `.activate()`, `.menuLocations()`, `.areas()` |
| `cms.grantPlugin()`, `revokePlugin()`, `commands()`, `runCommand()` | `cms.plugins.grant()`, `.revoke()`, `.commands()`, `.run()` |
| `cms.saveTaxonomy()`, `deleteTaxonomy()` | `cms.taxonomies.saveDeclaration()`, `.deleteDeclaration()` |
| `cms.fieldGroupsFor()`, `saveFieldGroup()`, `deleteFieldGroup()` | `cms.fieldGroups.for()`, `.save()`, `.delete()` |
| `cms.postComment()`, `moderateComments()`, `commentsOpen()` | `cms.comments.post()`, `.moderate()`, `.open()` |
| `cms.createPreviewLink()`, `previewByToken()`, `revokePreviewLinks()` | `cms.previews.create()`, `.open()`, `.revoke()` |
| `cms.autosave()`, `latestAutosave()`, `discardAutosave()` | `cms.autosaves.save()`, `.latest()`, `.discard()` |
| `cms.resources`, `readable()`, `plan()`, `migrate()` | `cms.schema.resources`, `.readable()`, `.plan()`, `.migrate()` |
| `cms.uploadAvatar()`, `receivePayment()` | `cms.users.uploadAvatar()`, `cms.payments.receive()` |

New: [`cossack cms types`](./cms/api.md#typed-records) writes the types of your own fields.

#### ORM query types

The type of a row now has only what the query loads. Run `cossack typecheck` and change these:

| Before | Now |
| --- | --- |
| `find({ relations: ['posts'] })`, `find({ with: ['posts'] })` | `find({ with: { posts: true } })`. The old form throws. The upgrade changes it. |
| `function show(user: User)` for a row of a model with relations | `function show(user: RowOf<User>)`, with `RowOf` from `@cossackframework/database` |
| `user.email` without `email` in `select` | Add it to `select`. Before, it was `undefined`. |
| `user.posts` without `posts` in `with` | Load it with `with` |
| `post.author = user` on a row without its author | Set `post.authorId`, or load `author` first |
| A relation in `where`, `order`, `insert()` or `update()` | Use its key column. Before, it threw. |
| `orm.loadRelations()` | Removed. Use `with`. |

`save()` now writes a relation only if you changed it. Before, it cleared the key of a row whose related row was soft-deleted. See [Relationships](../packages/database/docs/relationships.md#loading-relations).

#### Tests, checks and agents

| Before | Now |
| --- | --- |
| `@cossackframework/test-utils` | Removed. [`cossack/testing`](./testing.md) opens the pages of your application and calls their methods. For one component in a DOM, use `@cossackframework/core/testing/browser`. |
| A `vitest.config.ts` with plugins of Cossack | `export default cossackTest()` from [`cossack/vitest`](./testing.md) |
| `cossack check templates` as the check script | `cossack check` runs it together with all other checks |
| Nothing reported a server method that takes arguments without a schema | `cossack check` warns with `COSSACK_SERVER_INPUT_MISSING`. Add [`@Server({ input })`](./validation.md). |
| `@Server()` on `render()`, `head()`, `onMount()`, `onCleanup()` or `clientInit()` made the browser call the server again and again | The build refuses it. Remove the decorator. |
| A page file that exported a function could return a template, and answered 500 | The error says to export a class. `cossack check` finds it. |
| `cossack docs` printed every guide | It prints the list of pages. Use `cossack docs search <words>` or `cossack docs <page>`. |
| `cossack routes --json`, `cossack inspect routes --json` and `cossack check routes --json` returned every detail | They return a short form. `--full` returns the old one. |
| `cossack docs --json` returned every detail | It returns a short form. `--full` returns the old one. |
| An MCP tool of a CMS plugin could get wrong input | The CMS checks the input against the schema of the tool first |

New: [`cossack check`, `explain`, `call` and `logs`](./cossack-cli.md#cossack-check) help a coding agent, and you, to find and fix a problem. [`cossack add ai`](./ai.md) adds a chat and an MCP server.

#### Dashboard and database

- New: [`defineResource()`](./dashboard.md) gives a model a list, forms and permissions in the dashboard.
- The permission in a `navigation` item now also matches a pattern such as `report:*`, and the administrator sees every item.
- The build keeps the class names of models. Before, a model with `@Entity()` and no table name could read a wrong table in production.
- New in the ORM: [`Contains()`](./queries.md) finds text in upper and lower case on every database, and `constraintViolation()` names the rule that a refused write broke.
- New [tenants](./tenants.md#where-a-tenants-database-is) need no deploy and no `createdb`: a new D1 project keeps each one in a Durable Object, and a new PostgreSQL project in a schema. An existing project keeps its `src/orm/factory.ts` and its databases.

#### CMS plugins, search and import

- The CMS needs RomeDB 0.2.22 or later. After you apply the update in Tools → Schema, the search finds `Zürich` for `zurich`.
- The WordPress import makes blocks from the content, and imports the media, comments, authors and SEO texts too. Use `--no-media` and `--no-comments` to leave them out.
- New: `cossack generate plugin <name>`, `cossack generate theme <name>` and `cossack plugins search <words>`.
- New: the server code of an isolated plugin can [draw blocks](./cms/blocks.md#blocks-drawn-by-server-code).

#### Other changes

- Pages now have `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options` and `Referrer-Policy`. If another site shows your pages in a frame, see [Security headers](./deployment.md#security-headers-and-limits).
- Node: the server now compresses its answers. If your proxy compresses, pass `compress: false` to [`nodeApplication()`](./adapters.md#nodejs).
- Node: for `pnpm dev --port 4000`, copy `scripts/dev.js` from a new project. Before, only the `PORT` variable worked.
- Node: set the `build` script to `vite build`. It builds the browser and the server code together. The old two commands still work, but are slower.
- The page state is now in `<script type="application/json" id="cossack-state">`. Code that read `window.__INITIAL_STATE__ = ` from the HTML must read this element. In the browser, `window.__INITIAL_STATE__` exists after the client starts.
- `cossack:ready` and `window.__cossackReady` now come when every component on the page is interactive, so later than before. The options of a closed `Command` are not in the HTML.
- A method with `@Server()` never reaches the browser, also if it is named `render` or `head`, or has a client decorator. If it must run in the browser, remove `@Server()`.
- The build now fails, instead of sending server code to the browser, for `export *` in `src/auth.ts`, for mixins with undecorated methods, and for undecorated components that extend a class of another Cossack package. See [Build failures](./client-bundle.md#build-failures-and-class-discovery).
- In development, a failed page shows the error and its line instead of your `error` page. To see your own page, add `?cossack-error-page` to the address. See [Errors in development](./errors-handling.md#errors-in-development).
- An `HTTPException` that a page throws now shows your nearest `404` or `error` page with its status. Before, a browser got the message as text. To keep your own response, pass it as `res`. See [Answer with a status](./errors-handling.md#answer-with-a-status).
- `@cossackframework/solar-icons` 0.9 has one file for each icon. If you import one style, change `import { EyeIcon } from '@cossackframework/solar-icons/eye/bold'` to `import { EyeIconBold } from '@cossackframework/solar-icons/eye'`. Imports without a style stay the same. Projects from earlier releases have such imports in `src/pages/(public)/layout.ts` and `src/components/Chat.ts`.
- `cossack generate model` also adds the model to `src/models/index.ts`.
- Cloudflare: in `public/_headers`, delete the rule for `/assets/*` that sets `Cache-Control` with `immutable`. It also applies to a 404, so a browser that asks for a new script during a deployment can keep the 404 for a year. See [Static assets](./deployment.md#static-assets-and-authentication).
- Optional: add `"test": "vitest run"` to the scripts in `package.json`. New projects have it, with an example in `src/tests`.
- Optional: add `"vite.config.ts"` to `include` in `tsconfig.json`, so that `cossack typecheck` also checks the Vite configuration. New projects have it.
- Optional: delete `vite.config.dev.ts`. It was only for work on the framework itself. In `scripts/dev.js`, then also remove the lines that use `COSSACK_LOCAL`.
- Optional: copy the shorter theme script from `src/root.ts` of a new project.
- Optional: add `nonce="{{ cossackNonce }}"` to your own inline scripts in `src/root.ts`. See [Content Security Policy](./content-security-policy.md).
- These entry points had no use and are removed: `@cossackframework/framework/client`, `/runtime-adapter`, `/config-requirements`, `/markdown-frontmatter`, and `cossack/plugin-policy`. See [Versions and Public API](./versioning.md).

### Changes in 0.9.11

- Security: update every project. This release closes access gaps in the dashboard and the CMS.
- MySQL: `mysql2` before 3.25.0 has an SQL injection bug. `cossack upgrade` raises it. If you pinned it, change the version yourself.
- Markdown pages: also run `pnpm update hast-util-raw`. Your lockfile can keep an old `parse5` with a denial of service bug.
- View transitions: `::view-transition-old(.nav-forward)` in `src/style.css` never matched a transition type. Use `:root:active-view-transition-type(nav-forward)::view-transition-old(root)`, and the same for `new` and for other types ([Per-Link Transition Types](./view-transitions.md#per-link-transition-types)).
- `onNavigateComplete()` and `@On('navigate-complete')` now also run on mounted components, not only on the App, layouts and pages.
- `requireRole()`, `requireAllRoles()` and `requireAllPermissions()` throw on an empty list.
- The Google provider has no `issuer` option any more. Remove it.
- SMTP: port 465 uses TLS by default. Set `SMTP_SECURE=false` to turn it off.
- CMS content API: a page past the first 10,000 entries gives a 422 error. Use the export to read more.

### Changes in 0.9.10

- Cloudflare, recommended: a static page redirected to its address with a trailing slash (`/guide` to `/guide/`). To stop this, add `"html_handling": "drop-trailing-slash"` to `assets` in `wrangler.jsonc`.
- Tenants: to use `cossack migration up --tenants`, add `tenants` to `orm.config.ts` ([Migrating every tenant](./tenants.md#migrating-every-tenant)). If a tenant's database reads as changed, run `cossack migration rehash <names> --tenants` once.

### Changes in 0.9.9

- Security: projects need Vite 8.1.7 and, on Node, `ws` 8.23.0 or newer. `cossack upgrade` raises both.
- Password reset links and invitations that were sent before the update stop working. Send them again.
- Sign-in links need `'magic-link'` in `authMethods`. If your `src/dashboard.config.ts` lists `authMethods`, add it to keep them: `authMethods: ['credentials', 'magic-link']`.
- The Desktop target is removed (`@cossackframework/desktop`, the `desktop` feature, `isDesktop`). If `package.json#cossack.features` lists `desktop`, run `pnpm cossack remove desktop` before you upgrade. To keep a Desktop application, stay on 0.9.8.

### Changes in 0.9.8

- `JobOutbox.sent()` takes a list of keys and returns the number of rows that it removed. Change your own outbox to match.
- Run `deliverPending()` less often than the idle time of a database that sleeps, because each call reads it. Every 15 minutes is enough on RomeDB Cloud.

### Changes in 0.9.7

- Security: update every project with `auth`, `dashboard`, or the CMS. Before, a forged `Host` header could send a password reset link to another server. Links now use `APP_URL`, so set it in production. Without it, reset emails are only sent for requests to the local machine.

### Changes in 0.9.6

- CMS projects that went from 0.9.2 to 0.9.4 or 0.9.5 can lack `src/models/index.ts` and `CacheItem.ts`. If `cossack.template` is below `0.9.3`, run `cossack upgrade` until it installs 0.9.6, then once more. Otherwise copy the two files from a new CMS project.
- If a middleware throws on a page request, the nearest `error` page is shown. That page must not need values that the middleware sets.

### Changes in 0.9.5

Nothing to change.

### Changes in 0.9.4

- `createApp({ rpc: { maxJsonBytes } })` is now `rpc.maxRequestBytes`, from 1 byte to 16 MiB. `validateRpcResponseLimit` in core is now `validateRpcByteLimit`.
- A CMS project always uses RomeDB. Another `--database` fails with `COSSACK_CMS_DATABASE`.
- A CMS project on 0.9.2 needs two runs of `cossack upgrade`. After the second one, set `cossack.template` to `0.9.3`. Upgrade to 0.9.6 or newer, because 0.9.4 and 0.9.5 leave out two files.
- CMS: `cms.mail.before-send` filters get the real `kind` of account emails (verification, reset, magic link, invitation) instead of `other`.
- `plugins` from `@cossackframework/framework/plugins` is now a live binding, not a copy from when the module loads.

### Changes in 0.9.3

- A `@Server` method that calls `this.redirect()` now returns its value in the browser, not `undefined`. Remove `!result` checks after such calls.
- `post()` of a page refuses forms from other sites (403 `COSSACK_CROSS_SITE_REQUEST`). For a page that needs them, such as an OAuth `form_post` callback, set `@Page({ allowCrossSiteForms: true })`.
- The browser build removes `src/middlewares/**`, `src/server/**`, `*.server.ts`, `src/jobs`, `src/schedules`, `src/notifications`, and modules that import `@cossackframework/auth` (except `createAuthorizer`). Remove your own stubs for these.
- The browser build fails when client code passes a server method as a value (`items.map(this.row)`). Call it, or mark it with `@Client()`.
- RomeDB 0.2.27: keep `@romedb/client` and `@romedb/node` at the same version. Use `isClientFull(error)` instead of the error message.
- CMS repositories: `canRead` and `canUpdate` return a promise and take a context: `await repository.canUpdate(record, { principal })`. For lists, use `readable(records, context)` and `editable(records, context)`. `readerView(record, principal)` is now `readerViews(records, context)`.
- Accounts: the account migrations changed and do not apply to an existing database. There is no conversion. Create the database again with `cossack migration up`, then run the seeder or open `/auth/setup`.
- `sessions.kind` holds the type of a row (`auth`, `password_reset`, `verify`, `magic`, `oauth_state`, or `data`). `sessions.meta` is for your own data.
- `meta`, `roles.permissions`, `sessions.data`, `user_security.recovery`, and `passkeys.transports` are JSON columns. In raw SQL, use `sql.json(value)`.
- CMS accounts now come from the dashboard package, and the old account tables are dropped. Create the accounts again in `/auth/setup`. The project needs `orm.config.ts`, `src/orm/`, `src/models/`, `src/migrations/`, `src/seeders/`, and `src/middlewares/orm.ts`. `cossack upgrade` writes the missing ones and adds the dependencies. By hand, put `ormRequestMiddleware` first in `src/bootstrap/middlewares.ts`, and add the `migrate` and `schema:check` scripts to `package.json`.
- Auth and dashboard projects: `src/models/`, `src/migrations/`, `src/orm/factory.ts` (exports `tenantORM`), `src/seeders/application.seeder.ts`, and `src/bootstrap/middlewares.ts` (`tenantMiddleware`) changed. Compare them with a new project that has the same features and database.
- Tenants with shared sign-in: on a tenant's own domain, visitors must confirm on the main host before they are signed in.

### Stricter template checks in 0.9.2

A `@change` listener on a `<select>` or `<input>` gets an `Event`. Change handlers typed `(event: InputEvent) => void` to `(event: Event)`, and read the value from `event.currentTarget` or `event.target`.

### Projects from earlier releases

The first upgrade moves the recipe into `package.json` and deletes the file records in `.cossack/`. Copies of the sign-in pages and the dashboard in your project keep working but get no updates. To get them from the package, create a new project with the same features, and move your models, migrations, and pages into it.

### A copied CMS

If the project holds a copy of the CMS (`src/cms/`), the upgrade stops with `COSSACK_UPGRADE_CMS_COPIED`. Create a new project:

1. Run `cossack create my-site --features cms` with the same runtime.
2. Copy your plugins (`src/plugins/<name>/`), `content/`, `public/`, and scripts.
3. Copy your bindings and variables to `cloudflare.config.ts`, and your changes to `.env.example`, and the dependencies.
4. Use the same database. The content stays.

### A hand-written Node entry from 0.8

The server now reads the client manifest through `env.ASSETS`. `nodeApplication()` does this for you. In your own entry, add it, or production pages fail with `COSSACK_CLIENT_MANIFEST_MISSING`:

```ts
import { createStaticAssets } from '@cossackframework/node-adapter';

const env = { ...process.env, ASSETS: createStaticAssets({ root: './dist/client' }) };
```

### UI components from 0.8 to 0.9

Most components now take native attributes and events, need stable IDs, and can be controlled (`value` with `onValueChange`) or uncontrolled (`defaultValue`):

| Component | What to change |
| --- | --- |
| Textarea, Select, NativeSelect | Bind `.value`, not `value`. For a multiple select, mark the selected options instead. |
| InputGroup | Native input props go on the group. They reach the input. |
| PasswordInput | Use `value`, `onValueChange` and `disabled` instead of `type`, `.value` or `?disabled`. `showLabel`, `hideLabel` localize the button. |
| InputOTP | One native input with drawn slots: change selectors that expect one input per digit. `defaultValue` or `value` with `onValueChange`. `length` 1 to 32. |
| Combobox | Give an `id` and a label (`for` or `aria-label`). `defaultValue` or `value` with `onValueChange`. |
| MultiSelect | Give an `id` and a label. Read the tags with `FormData.getAll(name)`. |
| Calendar, DatePicker | Give an `id`. Dates are `yyyy-mm-dd` (check with `isCalendarDate`). DatePicker is a native date input with a calendar button. `placeholder` is gone. |
| Modal, Sheet, Drawer | `open` is controlled: set `open=false` in `onOpenChange`, or use `defaultOpen`. Drawer's attributes reach the dialog, not the panel. Give `aria-label` or `aria-labelledby`. |
| Popover | Give an `id`. Panel attributes go in `contentProps`. Use `data-side` instead of `cs-popover--<side>` classes. |
| DropdownMenu, ContextMenu | Give an `id`. ContextMenu also `menuLabel`. Panel attributes go in `menuProps`. A separator is its own `{ separator: true }` entry. |
| Tooltip | Give an `id` and a text `label` (not `content`). Put `aria-describedby` with that ID on the trigger. |
| HoverCard | Give `id`, `label` and `content`, and a focusable trigger. |
| AlertDialog | Give an `id` and a `title`. Set `open=false` in `onOpenChange`. `onAction` does not close it. |
| Command | Give an `id` and a `label`. Ctrl/Meta+K needs `shortcut: true`, on one palette only. |
| Accordion, Collapsible | Give an `id`. `summary` (Accordion) and `trigger` (Collapsible) are text or a template. Style the button with `triggerProps`. |
| Tabs | Give an `id` and a `label`. Use `value` with `onValueChange`, not the `active` field. Item labels that are not text need `ariaLabel`. |
| Toggle, ToggleGroup | ToggleGroup needs a `label`. Use `value` with `onValueChange` (ToggleGroup) or `pressed` with `onPressedChange` (Toggle), not the `selected` field. |
| Menubar | Give an `id` and a `label`, and each menu a `value`. Do not write `openMenu`. |
| NavigationMenu | Give an `id` and a `label`, and each section and link a `value`. `activeSection` is gone. |
| Pagination | Choose `onPageChange(page)` or `href(page)`, not both. |
| Breadcrumb | Each item needs a `value`. The last item keeps its `href`. |
| ButtonGroup | Give a `label`. |
| AspectRatio | The ratio box is a CSS `aspect-ratio` element: change selectors that used the padding wrapper. |
| Skeleton | A circle uses `circle: true` with `size`, not width and height. |
| Card, Item | Rename `interactive` to `hoverable`. A Card has no padding by default: give `padding="default"` when its content is not in `CardHeader`, `CardBody` or `CardFooter`. |
| Alert | Choose `announcement` (`assertive`, `polite` or `off`). Icons are imported entries. |
| Progress | Give a `label`. An omitted `value` means unknown progress. Pass 0 for zero. |
| Field | Give `label`, `for` and a `control(attributes)` callback that spreads the attributes onto the control, instead of a child. |
| Avatar, AvatarGroup | Give `alt` (empty for decoration). Group items need a `value` and `alt`. `overlap` is a positive distance. |
| Table | Attributes for the scrolling wrapper go in `wrapperProps`. |
| ScrollArea | Give a `label`. There is no nested viewport element. |
| Resizable | Use `primary` and `secondary` props, an `id` and a `label`. `defaultSize` is a percentage. |
| Sidebar | Give an `id`, a `label` and a `value` per item. `onToggle` receives the next collapsed value. `cs-sidebar__sublink` is now `cs-sidebar__link`. Offcanvas needs `restoreFocusTo`. |
| Toast | Call `toast` in the browser only. Use `show`, `dismiss`, `clear` instead of `toastStore.set` and `update`. |
| Carousel | Give an `id`, a `label` and `slides: [{ value, label, content }]` instead of children. Use `scrollToSlide(value)`, not `viewportRef`. |
| Attachment | Give a `name`. Choose the color with `statusVariant`, not the status text. |
| Bubble | Each reaction needs a `label`. Message shows name, time and avatar for both variants. |
| MessageScroller | Give an `id` and a `label`. Rename `newMessageLabel` to `jumpLabel`. Use `scrollToBottom()`, not `scrollRef`. |
| Icon | Use `variant` for the Solar style (`style` is CSS). Pass an imported `entry`. The name lookup is gone. |
| AuthForm (blocks) | Give an `id` and `onSubmit(data, { signal })`. Replace `social: true` with `providers` and `onSocial`. |
| CommandPalette (blocks) | Give an `id` and a `label`. Ctrl/Meta+K needs `shortcut: true`. |
| DashboardStat (blocks) | Each metric needs an `id`. Set `tone` for good or bad. `trend` is only the direction. |
| SettingsPanel (blocks) | Give an `id`. Use `defaultValues`, or `values` with `onValuesChange`. Button rows need `action` text, and the panel `onAction`. |

The browser entry of the renderer has no `renderToString`. Import it from `@cossackframework/renderer/server`.
