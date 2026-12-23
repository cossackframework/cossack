---
title: 'Upgrading'
description: 'Version control and updates for a Cossack project: what to commit, how to back up content, and the one command that updates a project.'
---

# Upgrading

A Cossack project updates with one command:

```bash
pnpm cossack upgrade
```

It moves the Cossack dependencies to the new release and installs them. That is the whole update: the packages your project mounts serve the CMS, the sign-in pages and the dashboard, and the files in your project are yours. See [`cossack upgrade`](/docs/cossack-cli.md#cossack-upgrade-dir) for every option.

## What is in your repository

A project holds your code and a small number of files that Cossack wrote for you.

| What | Where | Who changes it |
| --- | --- | --- |
| Your pages, components, plugins and themes | `src/` | You. |
| Files the scaffold wrote: entry files, configuration, models and migrations | `src/`, the project root | You. `cossack upgrade` does not change them. |
| The sign-in pages and the dashboard, on the database ORM | the `@cossackframework/dashboard` package | The package. The project holds no copy. |
| The CMS, when the project has it | the `@cossackframework/cms` package | The package. The project holds no copy. |
| Your CMS configuration | `src/cms.config.ts` | You. |
| Content | the database and media storage | Editors, in the dashboard. |

Without the CMS, a project with sign-in mounts the sign-in pages and the dashboard from `@cossackframework/dashboard`. It keeps `src/dashboard.config.ts` (sign-in methods, OAuth providers, dashboard modules) and its schema: the models, the migrations and the seeders.

With the CMS, the project mounts the CMS from the package (`package.json#cossack.packages`): its pages, the sign-in pages, the dashboard and the default theme. Its `src/` has `src/cms.config.ts`, the entry files, application configuration and your own plugins; it has no `src/dashboard/` or `src/pages/auth/` folder for an update to write into. To change how the CMS behaves, use a plugin, `src/cms.config.ts` or a child theme. To replace one page as a whole, use [`cossack eject`](/docs/cossack-cli.md#cossack-eject-package-path).

## What to commit

Commit:

- `src/`, `content/`, `public/` and the configuration files (`package.json`, the lockfile, `vite.config.ts`, `tsconfig.json`, `wrangler.jsonc`);
- `.cossack/scaffold.json`, `.cossack/plugins.json` and `.cossack/base/`, when the project has them. They record the pages you copied with `cossack eject` and the plugins you added, with the text each was made from, which `cossack upgrade` needs to merge your edits. The generated `.gitattributes` keeps `.cossack/base/` out of diffs.

A new project has no `.cossack/` folder to commit: the scaffold records nothing about the files it wrote. Its recipe is a few keys in `package.json`:

```json
"cossack": {
  "runtime": "cloudflare",
  "packages": ["@cossackframework/cms"],
  "features": ["cms"],
  "template": "0.9.0"
}
```

`features` is what `cossack add` and `cossack remove` change. `template` is the release your project's own files were written for.

Never commit:

- `node_modules`, `dist`, `.wrangler`;
- `storage/`, which holds the local database file and local media;
- secrets: `.dev.vars`, `.env`.

The generated `.gitignore` already does this.

## Content is data, not code

Posts, pages, media and settings are in the database and the media storage, not in the repository. Back them up on their own schedule:

- Tools → Export in the dashboard (a `.romedb` file or JSON);
- RomeDB Cloud's own backups;
- a copy of `storage/romedb` for a database file on your server.

A seed script that fills a new install is for first installs. It is not a backup.

## Database changes run themselves

A new CMS version may change the database. The changes are steps that only add: they run when the new build starts and finds steps it has not applied. You run no migration command.

Take a backup before you deploy an upgrade. An older build refuses a database that has steps it does not know. So going back to an older version means restoring the backup together with the older code.

## The workflow

1. Make a branch.
2. Run `pnpm cossack upgrade`. Add `--dry-run` first to see the plan and write nothing.
3. Resolve conflicts, if it lists any. Only a page you copied with `cossack eject` or a plugin file can conflict. A conflicting file is kept as it is. Edit it by hand, or run `pnpm cossack upgrade --conflicts=markers` and edit between the markers.
4. Run your tests and build. The build names any page you overrode that fell behind its package.
5. Take a backup of the database, then deploy.

The Update button in the CMS dashboard runs the same steps in your pipeline. See [CMS updates](/docs/cms/updates.md).

## The project's files are yours

`cossack upgrade` does not compare or change your files. It does this:

1. It sets the dependencies the recipe owns to the new release's versions. The ones you added or pinned stay.
2. It puts the release's keys into `pnpm-workspace.yaml` (build approvals, overrides) and keeps yours.
3. It installs.
4. It writes a file a mounted package needs and your project does not have (`src/cms.config.ts`, `src/dashboard.config.ts`, `src/stores.client.ts`), and the files a release adds to projects like yours, such as a CMS project's account models in 0.9.3. It writes a folder when your project has none, or when the folder holds only files of that release that you did not change. It never replaces a file.
5. It merges ejected pages and plugins, as described below.

Your `vite.config.ts` and `src/index.ts` call into the packages (`cossackApp()`, `nodeApplication()`, `cmsAppOptions`), and the `typecheck` script is `cossack typecheck`. A release changes what those calls do, not your files.

Rarely, a release needs a change in one of your files: a new binding in `wrangler.jsonc`, or a migration for a new column of the `users` table. The upgrade then lists the steps, and the build and `cossack typecheck` stop with `COSSACK_PACKAGE_HOST_OUTDATED` and the same list until they are done. Make the changes, then set `cossack.template` in `package.json` to the version the message names.

`cossack add` and `cossack remove` still change files: they compare your file with what your recipe renders, write the feature's part, and merge it with your edits. They stop when both changed the same lines.

The `scripts` of `package.json` are yours too: an upgrade does not change them.

## Plugins and ejected pages

After the install, `cossack upgrade` also:

- renders each plugin that came from an npm package again from its installed version, with your edits merged;
- merges the package's new text into each file you copied with `cossack eject`.

A plugin rendered from a folder or a tarball is not touched: run `cossack plugins upgrade <name> --source <new source>`.

## Projects from earlier releases

A project that still has file records (`.cossack/scaffold.json` with `files`, and `.cossack/base/` for them) loses them on its first upgrade: the recipe moves into `package.json`, and the records are deleted. Its own copies of the sign-in pages and the dashboard stay where they are and keep working, but no release updates them. To get them from the package, create a new project with the same features and move your models, migrations and pages into it.

### A copied CMS

Earlier releases copied the CMS's files into the project (`src/cms/`, `src/pages/dashboard/(cms)/` and more). This release does not migrate those projects, and `cossack upgrade` stops with `COSSACK_UPGRADE_CMS_COPIED`. Create a new project and move your own work into it:

1. `cossack create my-site --features cms` with the same runtime.
2. Copy your plugins (`src/plugins/<name>/`), `content/`, `public/` files and scripts.
3. Copy your changes to `wrangler.jsonc` or `.env.example`, and your own dependencies in `package.json`.
4. Point the new project at the same database. The content stays as it is.

### A hand-written Node entry from 0.8

Since 0.9 the server reads the client build's manifest through `env.ASSETS`, not from disk. An entry built with `nodeApplication()` passes it. A hand-written one, such as `serve({ fetch: request => app.fetch(request, env) })`, must add it, or every production page fails with `COSSACK_CLIENT_MANIFEST_MISSING`:

```ts
import { createStaticAssets } from '@cossackframework/node-adapter';

const env = { ...process.env, ASSETS: createStaticAssets({ root: './dist/client' }) };
```

### UI components from 0.8 to 0.9

In 0.9 most `@cossackframework/ui` components took native attributes and events on a
named element, and gained stable IDs and controlled or uncontrolled state
(`value` with `onValueChange`, or `defaultValue`). A component whose old props no longer type
check needs one of these changes:

| Component | What to change |
| --- | --- |
| Textarea, Select, NativeSelect | Bind `.value`, not `value`. For a multiple select, mark the selected options instead. |
| InputGroup | Native input props go on the group; they reach the input. |
| PasswordInput | Use `value`, `onValueChange` and `disabled` instead of `type`, `.value` or `?disabled`. `showLabel`, `hideLabel` localize the button. |
| InputOTP | One native input with drawn slots: change selectors that expect one input per digit. `defaultValue` or `value` with `onValueChange`; `length` 1 to 32. |
| Combobox | Give an `id` and a label (`for` or `aria-label`). `defaultValue` or `value` with `onValueChange`. |
| MultiSelect | Give an `id` and a label. Read the tags with `FormData.getAll(name)`. |
| Calendar, DatePicker | Give an `id`. Dates are `yyyy-mm-dd` (check with `isCalendarDate`). DatePicker is a native date input with a calendar button; `placeholder` is gone. |
| Modal, Sheet, Drawer | `open` is controlled: set `open=false` in `onOpenChange`, or use `defaultOpen`. Drawer's attributes reach the dialog, not the panel. Give `aria-label` or `aria-labelledby`. |
| Popover | Give an `id`. Panel attributes go in `contentProps`. Use `data-side` instead of `cs-popover--<side>` classes. |
| DropdownMenu, ContextMenu | Give an `id`; ContextMenu also `menuLabel`. Panel attributes go in `menuProps`. A separator is its own `{ separator: true }` entry. |
| Tooltip | Give an `id` and a text `label` (not `content`); put `aria-describedby` with that ID on the trigger. |
| HoverCard | Give `id`, `label` and `content`, and a focusable trigger. |
| AlertDialog | Give an `id` and a `title`. Set `open=false` in `onOpenChange`. `onAction` does not close it. |
| Command | Give an `id` and a `label`. Ctrl/Meta+K needs `shortcut: true`, on one palette only. |
| Accordion, Collapsible | Give an `id`. `summary` (Accordion) and `trigger` (Collapsible) are text or a template; style the button with `triggerProps`. |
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
| Progress | Give a `label`. An omitted `value` means unknown progress; pass 0 for zero. |
| Field | Give `label`, `for` and a `control(attributes)` callback that spreads the attributes onto the control, instead of a child. |
| Avatar, AvatarGroup | Give `alt` (empty for decoration). Group items need a `value` and `alt`; `overlap` is a positive distance. |
| Table | Attributes for the scrolling wrapper go in `wrapperProps`. |
| ScrollArea | Give a `label`; there is no nested viewport element. |
| Resizable | Use `primary` and `secondary` props, an `id` and a `label`; `defaultSize` is a percentage. |
| Sidebar | Give an `id`, a `label` and a `value` per item. `onToggle` receives the next collapsed value. `cs-sidebar__sublink` is now `cs-sidebar__link`. Offcanvas needs `restoreFocusTo`. |
| Toast | Call `toast` in the browser only. Use `show`, `dismiss`, `clear` instead of `toastStore.set` and `update`. |
| Carousel | Give an `id`, a `label` and `slides: [{ value, label, content }]` instead of children. Use `scrollToSlide(value)`, not `viewportRef`. |
| Attachment | Give a `name`. Choose the color with `statusVariant`, not the status text. |
| Bubble | Each reaction needs a `label`. Message shows name, time and avatar for both variants. |
| MessageScroller | Give an `id` and a `label`. Rename `newMessageLabel` to `jumpLabel`; use `scrollToBottom()`, not `scrollRef`. |
| Icon | Use `variant` for the Solar style (`style` is CSS). Pass an imported `entry`; the name lookup is gone. |
| AuthForm (blocks) | Give an `id` and `onSubmit(data, { signal })`. Replace `social: true` with `providers` and `onSocial`. |
| CommandPalette (blocks) | Give an `id` and a `label`. Ctrl/Meta+K needs `shortcut: true`. |
| DashboardStat (blocks) | Each metric needs an `id`. Set `tone` for good or bad; `trend` is only the direction. |
| SettingsPanel (blocks) | Give an `id`. Use `defaultValues`, or `values` with `onValuesChange`. Button rows need `action` text, and the panel `onAction`. |

The browser entry of the renderer no longer has `renderToString`: import it from
`@cossackframework/renderer/server`.

### Stricter template checks in 0.9.2

`cossack check templates` and the editor type event listeners by their element. A
`@change` listener on a `<select>` (or an `<input>`) receives an `Event`, so a handler
typed `(event: InputEvent) => void` no longer checks: type it `(event: Event)` and read
the value from `event.currentTarget` or `event.target`.

### Changes in 0.9.10

No change in a project is required. One is recommended for Cloudflare projects with static
pages:

- On Cloudflare, a static page answered its own address with a redirect to the address with
  a trailing slash (`/guide` to `/guide/`). New projects set `html_handling` so that the
  page answers at `/guide`. In an existing project, add it to `assets` in `wrangler.jsonc`:
  `"assets": { "binding": "ASSETS", "run_worker_first": ["/*", "!/assets/*"], "html_handling": "drop-trailing-slash" }`.
- `flash().keep()` and `reflash()` keep the flash data of a request for one more page request
  ([Keep flash data for one more request](./http.md#keep-flash-data-for-one-more-request)).
- The last segment of a route may be optional: `src/pages/posts/[[id]].ts` answers `/posts`
  and `/posts/42` ([Optional Segments](./routing.md#optional-segments)). An optional segment that is not last
  is still refused.
- Two changes sent at once can no longer remove or disable the last administrator, or the
  last network administrator.
- The dashboard removes expired sessions, sign-in steps, links and attempt counters itself,
  at most once an hour for each database.
- In the CMS, a file that is a user's avatar, or that a term's field values hold, counts as
  used in the media library.
- With tenants, `cossack migration up --tenants` migrates the main database and every
  tenant's ([Migrating every tenant](./tenants.md#migrating-every-tenant)). A project made
  before this release adds `tenants` to `orm.config.ts` first. A tenant's database that an
  earlier release migrated can read as changed: run
  `cossack migration rehash <names> --tenants` once.
- Every package ships the MIT license text.

### Changes in 0.9.9

- Security: projects need Vite 8.1.7 or newer, and `ws` 8.23.0 or newer on Node. Before
  Vite 8.1.7, someone who could reach a dev server started with `--host` could run code on
  that machine. Before `ws` 8.23.0, one client could use up the memory of a server with
  WebSockets. `cossack upgrade` raises both.
- On Cloudflare, the first call on a realtime connection that was idle for about ten seconds
  now runs. Before, a page, layout or component without `stateful: true` lost that call with
  *The realtime connection closed before the call finished*, and the browser reconnected.
- Password reset links and invitations sent before the update stop working: ask for a new
  reset link, or send the invitation again from **Users**. The token of such a link is now
  kept as its hash, like confirmation and sign-in links, so a row read from the database, a
  backup or an export no longer resets the account's password. Old rows are not converted;
  they expire within seven days.
- Sign-in links have their own key in `authMethods`: `'magic-link'`. A project that lists
  `authMethods` in `src/dashboard.config.ts` without it no longer offers *Email me a sign-in
  link*, and `/auth/magic` answers 404. To keep the links, add it:
  `authMethods: ['credentials', 'magic-link']`. A project without `authMethods` and the CMS
  keep them.
- A sign-in link returns to the page that sent the visitor to sign in (`?redirect=`), as a
  password sign-in does.
- `authMethods: ['magic-link']` signs in without passwords
  ([Sign-in links](./authentication.md#sign-in-links)).
- Cossack no longer has a Desktop target. `@cossackframework/desktop`, the `desktop` feature
  and `isDesktop` are removed. If `package.json#cossack.features` lists `desktop`, run
  `pnpm cossack remove desktop` before you upgrade. It removes the Electron entry, the Forge
  configuration and their dependencies, and keeps the web application. To continue with a
  Desktop application, stay on 0.9.8.

### Changes in 0.9.8

Nothing to change in a project, except one that has its own `JobOutbox`.

- Jobs: after a delivery, one statement removes the rows of the sent jobs, for each 50
  rows. A delivery of 100 jobs now costs four writes after the commit. `JobOutbox.sent()`
  takes a list of keys and returns the number of rows it removed: change a custom outbox
  to match. `createSqlJobOutbox` and `MemoryJobOutbox` need no change.
- Jobs: a send that the queue refuses now reaches the runtime's `logger`, with the job's
  key and the code `JOB_SEND_FAILED`. A send whose row was not removed gives
  `JOB_OUTBOX_FAILED`. A sweep claims jobs that no delivery tried before jobs whose send
  failed, so failing jobs no longer hold back new ones.
- Jobs: run `deliverPending()` less often than the idle time of a database that sleeps. A
  sweep with nothing to send still reads, and on RomeDB Cloud a read keeps the database
  running. Every 15 minutes is enough on RomeDB Cloud
  ([Jobs in the same write as the data](./jobs.md#jobs-in-the-same-write-as-the-data)).

### Changes in 0.9.7

This release has a security fix. Update every project that has the `auth` or `dashboard`
feature, or the CMS.

- Security: a password reset link now opens on the site's own address. Before, the
  forgot-password page built the link from the request's `Host` header, which the client
  chooses. On Node, a reset requested with a forged host sent the victim a link to another
  server, and one click there gave the reset token away. The link now comes from `APP_URL`,
  like the links that confirm an email or sign in. Make sure that `APP_URL` is set in
  production. Without it, only a request to this machine gets a reset mail, and no token is
  made for other requests.
- Jobs: a job can be saved in the same write as the data and sent after the commit
  ([Jobs in the same write as the data](./jobs.md#jobs-in-the-same-write-as-the-data)).
  Give `createJobRuntime` an `outbox` (`createSqlJobOutbox`), then use `prepare()`,
  `deliver()` and `deliverPending()`. `rqlStatement()` from `@cossackframework/romedb` puts
  the statements of the job in a RomeDB batch. A project that does not use it changes
  nothing.

### Changes in 0.9.6

Nothing to change in a project, except a CMS project that came from 0.9.2 (see the first
item).

- `cossack upgrade` completes a folder that holds only unchanged files of the release. With
  0.9.4 and 0.9.5, a CMS project on 0.9.2 got `src/models/` without `index.ts` and
  `CacheItem.ts`, and it did not type-check or build. The project's 0.9.2 CLI wrote some model
  files in its run, and the second run then treated the folder as the project's own. If your
  project is in that state and `cossack.template` is below `0.9.3`, run `cossack upgrade`
  until it installs 0.9.6, then one more time. If you already set `cossack.template`, copy
  the two files from a new CMS project.
- A `404` or `error` page reads `this.boundary` for the `type`, the `status` and the
  `requestId` of the response
  ([Error Handling](./errors-handling.md#what-the-page-is-told)).
- A middleware that throws now renders the nearest `error` page with status 500 when a
  browser asked for a page. Other requests get the JSON answer as before. The failed
  middleware does not run again for the `error` page, so that page must not need what the
  middleware sets.
- `createAuth({ sessionFailure: 'fail' })` fails the request when the session read throws,
  instead of continuing without a user
  ([Authentication](./authentication.md#when-the-session-read-fails)).

### Changes in 0.9.5

Nothing to change in a project.

- `createApp({ onServerFailure })` gives the application the error of every failure the
  framework answers itself: a page that fails while it loads or draws, a server method, an
  API handler and a middleware. The framework's production log lines still hold nothing of
  the error; the function decides what the application logs
  ([Server failure events](./server-logging.md#a-function-for-failures)).
- In development, a cleanup that fails after the response logs its cause after the failure
  line, as other failures do.
- `Command`: Ctrl+K (Cmd+K) opens the palette again right after Esc closed it.

### Changes in 0.9.4

- `createApp({ rpc: { maxJsonBytes } })` is `rpc.maxRequestBytes`, an integer from 1 byte to
  16 MiB. Core's `validateRpcResponseLimit` is `validateRpcByteLimit`.
- `@State({ send: false })` and `@Store({ send: false })` keep a field out of server method
  calls ([State Management](./states.md#keep-large-fields-out-of-calls)). A page that moved a
  large field to an HTTP route to stay under the request limit can keep it there, or mark it.
- A CMS project's database is always RomeDB. `cossack create` and `cossack add` refuse another
  `--database` for it (`COSSACK_CMS_DATABASE`), and the prompts no longer ask.
- A CMS project on 0.9.2 upgrades with two runs of `cossack upgrade`. The first runs the
  project's 0.9.2 CLI, and the build then stops with the CMS's host steps. The second runs the
  new CLI and writes the account files (see "Changes in 0.9.3" below). Then set
  `cossack.template` to `0.9.3`. In 0.9.4 and 0.9.5 the second run leaves two model files
  out: upgrade to 0.9.6 (see "Changes in 0.9.6" above).
- CMS: `cms.mail.before-send` filters get the real `kind` of account emails (verification,
  reset, magic link, invitation) instead of `other`.
- CMS themes: `templates/members.ts` fills the `members` template. `{{ pattern name /}}`
  matches a pattern's ID or the slug of its title.
- A Workers CMS project with schedules: the `scheduled` handler runs app schedules only for
  the crons they declare, so the CMS's every-minute tick no longer fails.
- `plugins` from `@cossackframework/framework/plugins` is a live binding of the plugin
  registry, not a copy made when the module loads.

### Changes in 0.9.3

- A `@Server` method that calls `this.redirect()` completes in the browser with the value it
  returned, not `undefined`. A `!result` check after such a call can go.
- A page's `post()` refuses form posts from other sites (403 `COSSACK_CROSS_SITE_REQUEST`).
  A page that another site posts to, such as an OAuth `form_post` callback, sets
  `@Page({ allowCrossSiteForms: true })`.
- The browser build stubs `src/middlewares/**`, `src/server/**`, `*.server.ts` and the recipes'
  `src/jobs`, `src/schedules` and `src/notifications`, and a module that imports
  `@cossackframework/auth` (other than `createAuthorizer`). A browser stub of your own for
  these folders can go.
- The browser build fails when a kept method passes, rather than calls, a method it removes
  (`items.map(this.row)`). Call it or mark it `@Client()`.
- RomeDB 0.2.27 (`@romedb/client` and `@romedb/node`; keep both at the same version). A refusal
  for lack of places carries `limit`, which `isClientFull(error)` tests; do not match its
  message. The binding no longer opens a new client when calls are stranded: the client gives
  their places back once their deadline passes.
- CMS repositories: `canRead` and `canUpdate` return a promise and take a context, so they see
  `memberOf` rules: `await repository.canUpdate(record, { principal })`. For lists,
  `readable(records, context)` and `editable(records, context)` give the allowed IDs, and
  `readerView(record, principal)` is `readerViews(records, context)`.
- Accounts: the account migrations are nine files that create each table whole. They do not
  apply over a database made from the earlier ones, and nothing converts it: recreate the
  database (`cossack migration up`, then the seeder or `/auth/setup`).
- `sessions.kind` holds what a row is (`auth`, `password_reset`, `verify`, `magic`,
  `oauth_state`, or `data` for the database session store). `sessions.meta` is your own.
- `meta`, `roles.permissions`, `sessions.data`, `user_security.recovery` and
  `passkeys.transports` are JSON columns. In raw SQL, bind a JSON value with `sql.json(value)`:
  on MySQL a bare string never matches a JSON column.
- CMS: sign-in, accounts, roles and sessions are the dashboard package's, and a network's sites
  are its tenants. The CMS's own account tables are dropped; make the accounts again through
  `/auth/setup`. The accounts are ORM models on the CMS's RomeDB database, so a CMS project
  needs `orm.config.ts`, `src/orm/`, `src/models/`, `src/migrations/`, `src/seeders/` and
  `src/middlewares/orm.ts`. `cossack upgrade` writes the ones the project lacks and adds
  `@cossackframework/database` and `reflect-metadata`. By hand: `ormRequestMiddleware` goes
  first in `src/bootstrap/middlewares.ts`, and the `migrate` and `schema:check` scripts go in
  `package.json`.
- Auth and dashboard projects: `src/models/`, `src/migrations/`, `src/orm/factory.ts` (which
  exports `tenantORM`), `src/seeders/application.seeder.ts` and `src/bootstrap/middlewares.ts`
  (`tenantMiddleware`) change. Compare them with a project that `cossack create` makes with the
  same features and database. The upgrade writes the new models the project lacks.
- A tenant's own domain with shared sign-in: the main host asks the visitor to confirm before
  it signs them in there.
