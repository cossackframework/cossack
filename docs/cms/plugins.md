---
title: 'CMS Plugins'
description: 'Create, install, grant and upgrade a CMS plugin.'
---

# CMS Plugins

A plugin is an npm package with a manifest and source files. `cossack add plugin` copies the source into `src/plugins/<name>/`, where it becomes part of your application. The plugin does nothing until an administrator grants what it asks for.

## Start a plugin

```bash
cossack generate plugin support-desk
```

This writes `src/plugins/support-desk/` in your project, with records, a dashboard page, a block and a hook. Change it, then apply the change under Tools → Schema and grant the plugin under Plugins.

To share a plugin, add `--package`. The command then writes an npm package in `./support-desk/`. `cossack plugins search [words]` finds published plugins.

## The package

```
support-desk/
├── package.json
├── cossack-plugin.json
└── plugin/
    ├── server.ts
    ├── ui.ts
    ├── pages/dashboard/support/index.ts
    ├── components/DeskBadge.ts
    ├── lang/en.json
    ├── config/desk.ts
    ├── middlewares.ts
    ├── templates/        (themes)
    └── assets/           (logo, cover, stylesheets, fonts)
```

`package.json`:

```json
{
  "name": "@acme/support-desk",
  "version": "1.0.0",
  "type": "module",
  "keywords": ["cossack-plugin"],
  "cossack": { "plugin": "cossack-plugin.json" },
  "files": ["plugin", "cossack-plugin.json"]
}
```

`cossack-plugin.json`, with every field in [Plugin manifest](/docs/cms/manifest.md):

```json
{
  "schemaVersion": 1,
  "name": "support-desk",
  "version": "1.0.0",
  "description": "Support tickets",
  "compatibility": { "@cossackframework/cms": ">=0.9.0" }
}
```

The two versions must be the same. A plugin has at most 2,000 files, 1 MiB each and 16 MiB in total.

Pack it and add it to a project. You can also give a directory or an npm package name:

```bash
npm pack
cossack add plugin ./support-desk-1.0.0.tgz
```

## Files in a plugin

Every file is optional.

### `server.ts`

Exports `register(context)`, which runs once at startup:

```ts
import { beforeWrite } from '@cossackframework/cms';
import type { PluginContext } from '@cossackframework/cms/server';

export function register(context: PluginContext) {
  context.hooks.addFilter(beforeWrite, (draft, { input }) =>
    input.resource === 'support-desk/tickets' && typeof draft.subject === 'string'
      ? { ...draft, subject: draft.subject.trim() }
      : draft);

  context.commands.add('close-all', async (input, { principal }) => {
    const tickets = context.cms.resource('support-desk/tickets');
    const page = await tickets.list({ where: { status: 'open' }, limit: 100 }, { principal });
    for (const ticket of page.records) {
      await tickets.update(ticket.id, { status: 'closed' }, { principal, expectedRevision: ticket.rev });
    }
    return { closed: page.records.length, reason: input.reason ?? null };
  });
}
```

| Context member | Use |
| --- | --- |
| `name`, `version`, `resources` | From the manifest. |
| `hooks.addAction(point, handler, { priority })`, `hooks.addFilter(…)` | Handle a [hook](/docs/cms/hooks.md) that the manifest lists. |
| `hooks.point(name, kind)`, `hooks.doAction(point, payload)`, `hooks.applyFilters(point, value, input)` | [Points of your own](/docs/cms/hooks.md#points-a-plugin-provides). |
| `commands.add(name, handler)` | Handle a [command](#commands). |
| `settings.get(name)`, `settings.all()` | Read the plugin's [settings](/docs/cms/settings.md#plugin-settings). Call them in handlers, not directly in `register()`. |
| `cms.resource(id)` | Records: `get`, `list`, `count`, `search`, `create`, `update`, `delete`. For your own resources and the granted ones. |
| `cms.batch(writes, { principal, guards })` | [Write batches](#write-batches). |
| `fetch` | `fetch`, only for the hosts in `permissions.network`. |
| `files`, `mail`, `jobs`, `users`, `cache`, `secrets`, `ai`, `payments` | [Capabilities](#capabilities). |

A theme can also export [`loaders`](/docs/cms/themes.md#loaders).

#### Write batches

`cms.batch()` saves several writes together or not at all. Guards are conditions that must hold at that moment:

```ts
const [registration, shift] = await context.cms.batch([
  { update: 'acme/registrations', id, patch: { status: 'approved' }, expectedRevision: registration.rev },
  { update: 'acme/shifts', id: shift.id, patch: { approved: shift.approved + 1 }, expectedRevision: shift.rev },
], { principal, guards: [
  { name: 'capacity', resource: 'acme/registrations', where: { shift: shift.id, status: 'approved' }, count: { max: shift.capacity - 1 } },
  { name: 'pending', resource: 'acme/registrations', id, where: { status: 'pending' } },
] });
```

- A write is `{ create, input, id? }`, `{ update, id, patch, expectedRevision }` or `{ delete, id, expectedRevision }`.
- A guard counts the records that match `where` and `id`. `count` is `{ min }`, `{ max }` or both. The default is `{ min: 1 }`.
- If a guard fails or a record changed, the error is `CMS_CONFLICT`, and `error.fields` names the guard or the record.
- A batch has 1 to 10 writes and at most 10 guards. A record can appear once.

#### Capabilities

Ask for a capability in the manifest's [`permissions`](/docs/cms/manifest.md#permissions). A call fails with `CMS_FORBIDDEN` without the grant, and with `CMS_UNAVAILABLE` if the plugin is inactive or the site does not have the service.

```ts
export function register(context: PluginContext) {
  context.jobs.handle('notify', async (payload: { ticket: string }, { principal }) => {
    const ticket = await context.cms.resource('support-desk/tickets').get(payload.ticket, { principal });
    const owner = ticket && await context.users.get(String(ticket.owner));
    if (owner) await context.mail.send({ to: owner.email, subject: 'Your ticket was updated', text: `See ${ticket.subject}.` });
  });
  context.hooks.addAction(afterCommit, async event => {
    if (event.resource === 'support-desk/tickets') await context.jobs.enqueue('notify', { ticket: event.id }, { key: `${event.id}:${event.revision}`, delayMs: 60_000 });
  });
}
```

| Member | Use |
| --- | --- |
| `files.upload({ name, contentType, body, size?, title?, alt? })`, `get`, `open`, `list`, `update`, `delete`, `url(file)` | Files in the media library. `body` is a stream (with `size`), bytes or a string. A plugin can change only its own files. |
| `mail.send({ to, subject, text, replyTo? })` | One email to one recipient. The subject has up to 200 characters, and the text up to 100 KB. |
| `jobs.handle(name, handler)` | The handler gets the payload and `{ principal, scheduledAt, signal }`. A job that throws an error is retried, up to ten attempts. |
| `jobs.enqueue(name, payload?, { at?, delayMs?, key? })` | Runs a job now or later, within a year. The payload is JSON up to 64 KB. A job with the same `key` is queued once. |
| `users.get(id)`, `findByEmail`, `list({ search, role, limit, offset })` | Members of the site. |
| `users.create({ email, name, password?, roles? })`, `setMeta(id, value)` | Creates a member, or stores a value with one. `roles` can only be roles that hold no other permissions than the plugin's own. |
| `cache.get`, `set(key, value, ttlMs?)`, `delete`, `remember(key, ttlMs, compute)` | The cache of the site. A key has up to 150 characters. |
| `secrets.get(name)` | An environment variable from `permissions.secrets`, or undefined. Write the name as a string literal. |
| `ai.complete({ system?, prompt, maxTokens? })` | The AI model of the application. Limits: 60,000 characters for the prompt, 8,000 for the system text, 4,000 tokens for the answer. |
| `payments.checkout({ amount?, currency?, description?, priceId?, mode?, successUrl, cancelUrl, customerEmail?, reference?, metadata? })` | Returns `{ id, url }`. Send the buyer to `url`. `amount` is in the smallest unit, such as cents. `mode` is `payment` or `subscription`. The result arrives as [`cms.payment.event`](/docs/cms/hooks.md#resources) with your `reference`. |

#### Unrestricted access

With `"permissions": { "unrestricted": true }`, a plugin can use the database, the whole host and every environment variable, also of other sites in the network. Install such a plugin only if you trust its author. Its code can run as soon as the application starts, before anyone grants it.

```ts
context.commands.add('report', async () => {
  const { db, host, env } = await context.unrestricted();
  const result = await db.read([{ rql: 'SELECT count(*) FROM cms_audit' }]);
  return Number(result.results[0].rows[0][0]);
});
```

- `cossack add plugin` asks for confirmation. In a script, pass `--allow-unrestricted`. `--yes` and `--force` are not enough.
- Only a network admin can grant it, in the dashboard.
- If you disable the plugin, code that it runs at startup still runs. To stop it, run `cossack plugins remove`.

### `ui.ts`

Exports components. It also runs in the browser, so do not put server code or secrets in it.

```ts
import { Component, Cossack } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Component()
export class SupportWidget extends Cossack {
  render() {
    return html`<div class="rounded-lg border border-border p-4">Support desk is active</div>`;
  }
}

@Component()
export class SupportContact extends Cossack<{ block: { data: { email?: string } } }> {
  render() {
    return html`<p>Write to ${this.props.block.data.email ?? ''}</p>`;
  }
}

export const slots = { 'dashboard.overview': [SupportWidget] };
export const blocks = { contact: SupportContact };
```

| Export | Use |
| --- | --- |
| `slots['dashboard.overview']` | Components on the overview page of the dashboard. |
| `blocks` | A component for each [block](/docs/cms/blocks.md#blocks-from-a-theme-or-plugin) in the manifest. |
| `head` | `({ site, helpers, plugin }) => HeadValue` adds tags to every page of the site. `plugin.asset('assets/blocks.css')` is the URL of a file. |
| `theme` | Templates of a [theme](/docs/cms/themes.md). |

### `pages/`

Pages, layouts and API routes, as in `src/pages`. They answer only while the plugin is active.

- `pages/dashboard/support/index.ts` serves `/dashboard/support` in the dashboard.
- `pages/(site)/docs/guide.md` serves `/docs/guide` with the header and footer of the theme.
- `pages/api/support/tickets.ts` serves `/api/support/tickets`. See [API routes](../api-routes.md).
- If the application has the same path, the build fails with `COSSACK_PLUGIN_ROUTE_CONFLICT`.

A page reads the plugin's data through `plugins.for(name)`:

```ts
import { Cossack, Page, server$ } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { pageHeader } from '@cossackframework/ui/blocks';

@Page({ transport: 'http' })
export default class SupportDesk extends Cossack {
  open = server$(async () => {
    const tickets = this.c.get('cms').plugins.for('support-desk').resource('support-desk/tickets');
    return tickets.count({ where: { status: 'open' } }, { principal: this.c.get('principal') });
  }, { initial: 0 });

  render() {
    return html`${pageHeader('Support', { description: 'Open tickets.' })}<p>${this.open}</p>`;
  }
}
```

### Other files

| File | Use |
| --- | --- |
| `components/` | Components that your pages import. |
| `lang/<locale>.json` | Text of the plugin. Read `title` as `__('support-desk::title')`. |
| `translations/` | A [language pack](/docs/cms/languages.md#language-packs). |
| `config/<file>.ts` | Configuration. Read `greeting` from `config/desk.ts` as `config('support-desk::desk.greeting')`. Run `cossack config --generate` after you add a file. |
| `middlewares.ts` | A default export with a list of Hono middleware. It runs after the application's own. |
| `templates/` | Templates of a theme. |
| `assets/` | Logo, cover, stylesheets and fonts. |

## Lifecycle

1. Add the plugin with `cossack add plugin` and run `pnpm install`.
2. Build and deploy the application.
3. If the plugin has resources or collections, apply the database changes under Tools → Schema.
4. Open Plugins in the dashboard and grant the plugin. In code, use `cms.plugins.grant(name, principal)`.

A theme without other features needs no grant. Activate it under Appearance → Themes.

If you disable a plugin, its hooks, pages, blocks and collections stop, and its data stays. `cms.status()` lists each plugin with `active`, `reason` and `missing` grants.

## Where server code runs

| Mode | Where | Protection |
| --- | --- | --- |
| Isolated | Its own Worker on Cloudflare | The runtime allows only what is granted. |
| In the application | The application | The build checks the source, but malicious code can avoid the checks. Review plugins from others. |
| Unrestricted | The application | None. |

A plugin is isolated if it has only `server.ts`, `plugin.json`, `lang/`, `translations/` and `assets/`. It can still have UI: [settings](/docs/cms/manifest.md), and [blocks drawn by server code](/docs/cms/blocks.md#blocks-drawn-by-server-code). All other plugins, and every plugin on Node.js, run in the application.

Isolated plugins need the Workers Paid plan and a Worker Loader binding, which `cossack add plugin` adds to `cloudflare.config.ts`. Without the binding, the build fails with `COSSACK_PLUGIN_ISOLATION_BINDING`. To run a plugin in the application instead, add it with `--in-app`.

Rules for isolated plugins:

- Payloads and results must be data. Functions and class instances fail with `COSSACK_PLUGIN_PAYLOAD`.
- Use `context.fetch`. Global `fetch` and sockets do not work, and `process.env` is empty. Node.js and `cloudflare:` imports fail with `COSSACK_PLUGIN_ISOLATED_IMPORT`.
- Pass the principal that the handler received, or `systemPrincipal('plugin:<name>')`.
- `register()` can run many times, so only register handlers in it.
- On Cloudflare, a hook can use 50 ms of CPU and 50 subrequests. A command or job can use 1,000 of each.

## Policy lints

`cossack plugins check` and `vite build` check the source of plugins:

| Code | Problem |
| --- | --- |
| `COSSACK_PLUGIN_RAW_QUERY` | Direct database access, or an import of `@cossackframework/cms/server`. Importing types is allowed. Use `context.cms`. |
| `COSSACK_PLUGIN_NETWORK` | Global `fetch` or sockets, or a host that is not in `permissions.network`. Use `context.fetch` with a literal URL. |
| `COSSACK_PLUGIN_PERMISSION` | A permission or resource that is not in the manifest. |
| `COSSACK_PLUGIN_SECRET` | `process.env` or a secret of the host. |
| `COSSACK_PLUGIN_HOOK` | A hook that is not in the manifest. |
| `COSSACK_PLUGIN_PARSE` | A file that does not parse. |
| `COSSACK_PLUGIN_UNRESTRICTED` | A warning: the plugin has unrestricted access, and only the parse check applies. |

## Commands

Declare a command in the [manifest](/docs/cms/manifest.md#commands) and handle it with `context.commands.add()`. The handler gets the options and `{ principal, signal }`, and returns JSON.

```bash
cossack support-desk:close-all --reason "Spring cleaning"
```

The CLI sends the command to the running site with the login from `cossack cms login`. See [Signing in](/docs/cms/api.md#signing-in). The command runs with the permissions of that user, who needs dashboard access and the `permission` of the command.

## Upgrade and remove

```bash
cossack plugins list
cossack plugins upgrade support-desk --source ./support-desk-1.1.0.tgz
cossack plugins remove support-desk
```

An upgrade keeps the files that you edited. If the new version changed the same file, the upgrade stops with `COSSACK_PLUGIN_CONFLICT` and writes nothing. `--force` overwrites your edits. If the new version asks for more, the plugin is inactive until you grant it again.

A package can also serve plugins without a copy in your project, like the default theme. See [Routes from a package](../routing.md#routes-from-a-package). To replace such a plugin, put one with the same name under `src/plugins/`.

## Testing a plugin

- Add the packed plugin to a test application. Run `cossack plugins check`, the type check and `vite build`.
- For hooks and commands, create a host with `createCMS({ db, plugins })`. Each plugin is `{ name, version, manifest, module: { register } }`. Then call `cms.plugins.grant()` and `cms.plugins.run()`, or write through a repository.
