---
title: 'CMS'
description: 'What the Cossack CMS is, what a project holds, and where to extend it.'
---

# CMS

`@cossackframework/cms` is an open-source CMS on RomeDB. You define collections in the dashboard, write content as blocks and rich text, and choose a theme for the public site. Plugins add blocks, dashboard pages, hooks and commands.

```bash
cossack add cms
```

The pages of the CMS, the dashboard and the default theme stay in the package, so an update replaces them. Every file in your project is yours. See [`cossack add cms`](/docs/cossack-cli.md#cossack-add-cms).

## What the project holds

| File | Use |
| --- | --- |
| `src/cms.config.ts` | The configuration of the CMS. |
| `src/plugins/<name>/` | Your plugins and themes. |
| `src/pages/` | [Your own pages](/docs/cms/custom-pages.md), if you add any. |
| `src/bootstrap/middlewares.ts` | The middleware of the CMS, then your own. |
| `src/config/*.ts` and the entry files | As in every Cossack project. |

`src/cms.config.ts` exports:

| Export | Use |
| --- | --- |
| `storage` | `cloudflareStorage` from `@cossackframework/cms/storage/cloudflare`, or `nodeStorage` from `@cossackframework/cms/storage/node`. |
| `resources` | Resources that you declare in code. |
| `modules` | The built-in modules. |
| `options` | An object, or a function `(env, site) => ({ ... })`. |

To keep one kind of data elsewhere, replace a member of `storage`:

```ts
import { nodeStorage } from '@cossackframework/cms/storage/node';

export const storage = { ...nodeStorage, mediaStorage: () => myStorageProvider };
```

`options` can set `reservedPaths`, `blocks`, `settings`, `taxonomies`, `oauth`, `files`, `payments`, `ai`, `purgers`, `mail`, `mailFrom` and `updates`. `reservedPaths` and `purgers` add to the defaults. The others replace the default.

These environment variables turn on services:

| Variable | Service |
| --- | --- |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Payments. The webhook is `POST /api/cms/payments/webhook`. |
| `ANTHROPIC_API_KEY`, or a Workers AI binding `AI` | The writing assistant and `context.ai` in plugins. |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Bot checks on sign-in, registration, comments and forms. |
| `CLOUDFLARE_API_TOKEN` | [Cache](/docs/cms/cache.md#node-behind-cloudflare) purges for Node behind Cloudflare. Workers needs no token. |
| `CMS_UPDATE_HOOK_URL`, `CMS_UPDATE_HOOK_TOKEN` | The [Update button](/docs/cms/updates.md). |

## Changing the CMS

Choose the first option that is enough:

1. A [plugin](/docs/cms/plugins.md) for blocks, hooks, dashboard pages and commands.
2. `src/cms.config.ts` for providers and settings in code.
3. A [child theme](/docs/cms/themes.md#child-themes) for the look of the site.
4. [`cossack eject`](/docs/cossack-cli.md#cossack-eject-package-path) to copy one page or the default theme into the project. `cossack upgrade` merges later changes into the copy.

To update the CMS, run `pnpm cossack upgrade`. See [Updates](/docs/cms/updates.md).

## Guides

| Guide | Topic |
| --- | --- |
| [Plugins](/docs/cms/plugins.md), [Manifest](/docs/cms/manifest.md), [Hooks](/docs/cms/hooks.md) | Extend the CMS. |
| [Themes](/docs/cms/themes.md), [Menus](/docs/cms/menus.md) | Build the public site. |
| [Blocks](/docs/cms/blocks.md), [Block references](/docs/cms/block-references.md) | Content. |
| [Your own pages](/docs/cms/custom-pages.md) | Pages and API routes in the project. |
| [Management API, CLI and MCP](/docs/cms/api.md) | Manage a site from a script or an agent. |
| [Live Edit](/docs/cms/site-editing.md), [Co-editing](/docs/cms/collaboration.md), [Notes](/docs/cms/notes.md) | Edit content. |
| [Settings](/docs/cms/settings.md), [Languages](/docs/cms/languages.md), [Multisite](/docs/cms/multisite.md) | Configure sites. |
| [Automations](/docs/cms/automations.md), [Cache](/docs/cms/cache.md), [Health](/docs/cms/health.md), [Updates](/docs/cms/updates.md) | Operate a site. |

## Imports

| Import | Use |
| --- | --- |
| `@cossackframework/cms` | Fields, collections, blocks, hooks, permissions and theme types. Safe in the browser. |
| `@cossackframework/cms/server` | `createCMS` and server types. Server only. A plugin can import only types from it. |
| `@cossackframework/cms/storage/cloudflare`, `/storage/node` | Storage for `src/cms.config.ts`. |
| `@cossackframework/cms/cloudflare` | Isolated plugins on Workers. |
| `@cossackframework/cms/app/<path>` | A module of the served application, such as `app/cms/guards`. |

## Entry access

- Unpublish on takes an entry back to draft at a set time.
- Members only hides the content, excerpt and fields of an entry from visitors who are not signed in. Member roles limits it to certain roles. The content is also hidden in search, Markdown and the API.
- A password protects one entry in the same way.

## How an application hosts the CMS

A project with `cossack add cms` does this for you. To host the CMS yourself, create one host per process and set `cms` and `principal` on each request:

```ts
import { createCMS } from '@cossackframework/cms/server';
import { plugins } from '@cossackframework/framework/plugins';

const cms = createCMS({ db, people, modules, resources, plugins, storage, images, mail });
await cms.ready(); // once per request
```

- `db` is the RomeDB client. The CMS needs RomeDB 0.2.22 or later.
- `people` is the `PeoplePort`: accounts, roles and sign-in.
- `mail` is the `EMAIL` binding of Cloudflare, the SMTP sender of the Node adapter, or any object with `send({ to, from, subject, text, html, replyTo? })`. Send email with `cms.mail.send({ kind, to, subject, text })`.

While `APP_URL` is a local address, the dev server prints every email in the terminal. `GET /api/cms/dev/mail` lists them.

## Data

- A resource is a declaration with fields and access rules. Its table is `r__<owner>__<name>`.
- A collection is a resource named `cms/<name>` with features such as content, revisions and a public path.
- Each write saves the record, its revision, an audit row and an event together, or saves nothing.
- Hooks, webhooks and automations run after the write, and are retried if they fail.
- Values of field groups on users are in `cms/user_fields`. Values on terms are in `cms/tf_<taxonomy>`.
- Search requires every word. It supports `"phrases"` and `-word`. The last word matches as a prefix. Accents do not matter: `cafe` finds `Café`. There is no stemming.

`cossack docs search <words>` finds the guides on resources, repositories and collections.
