---
title: 'CMS Plugin Manifest'
description: 'Every field of cossack-plugin.json.'
---

# CMS Plugin Manifest

`cossack-plugin.json` declares what a plugin adds and what it asks for. If a field is unknown or invalid, the plugin stays inactive and the Plugins page shows the reason.

```json
{
  "schemaVersion": 1,
  "name": "support-desk",
  "version": "1.0.0",
  "description": "Support tickets",
  "author": { "name": "Acme", "url": "https://acme.example", "email": "hello@acme.example" },
  "compatibility": { "@cossackframework/cms": ">=0.9.0" },
  "resources": [{ "name": "tickets", "titleField": "subject", "ownership": true, "fields": { "...": "..." } }],
  "blocks": [{ "name": "support-desk/contact", "label": "Support contact", "fields": { "...": "..." } }],
  "hooks": [{ "point": "cms.resource.before-write", "version": 1 }],
  "permissions": { "resources": { "cms/posts": ["read"] }, "define": ["support-desk:triage"] },
  "ui": { "slots": { "dashboard.nav": [{ "label": "Support", "href": "/dashboard/support" }] } },
  "commands": [{ "name": "close-all", "description": "Close every open ticket.", "permission": "support-desk:triage" }]
}
```

## Identity

| Field | Rule |
| --- | --- |
| `schemaVersion` | Always `1`. |
| `name` | 1 to 64 lowercase letters, digits and single hyphens. Reserved: `cms`, `app`, `core`, `system`, `form`, `editor`, `cossack`, `framework` and names that start with `cms-`. |
| `version` | A semantic version, the same as the package version. |
| `description` | At most 500 characters. |
| `author` | `{ name, url?, email? }`. |
| `logo`, `cover` | An image in `assets/`. The default is `assets/logo.*` (square) and `assets/cover.*` (4:3). |
| `source` | The source directory in the package. The default is `plugin`. |
| `compatibility` | Package names and version ranges. |
| `dependencies` | npm packages that the plugin imports. `cossack add plugin` adds them to the application. Run `pnpm install` afterward. |

The name is the prefix of everything that the plugin owns: resources (`<name>/<resource>`), blocks (`<name>/<block>`), permissions (`<name>:<permission>`), hooks (`<name>.<point>`) and translations (`<name>::`).

## `settings`

Settings of the plugin. The CMS creates the form under Settings → Plugins. See [Plugin settings](/docs/cms/settings.md#plugin-settings).

## `resources`

Records that the plugin owns:

```json
{
  "name": "tickets",
  "label": "Tickets",
  "titleField": "subject",
  "ownership": true,
  "fields": {
    "subject": { "kind": "string", "required": true, "max": 120, "search": true },
    "status": { "kind": "enum", "values": ["open", "closed"], "required": true, "default": "open", "index": true },
    "body": { "kind": "text", "search": true }
  },
  "access": {
    "read": "authenticated",
    "create": "authenticated",
    "update": { "any": ["owner", { "permission": "support-desk/tickets:update" }] },
    "delete": { "permission": "support-desk/tickets:delete" }
  },
  "migrations": [{ "version": 1, "kind": "backfill", "field": "status", "value": "open" }]
}
```

| Property | Use |
| --- | --- |
| `fields` | At most 24 fields, or 160 with `schemaless`. Kinds: `string`, `text`, `enum` (`values`), `integer`, `bigint`, `number`, `boolean`, `datetime` (Unix milliseconds), `reference`, `json`, `vector`, `blocks`, `richtext`, `rows`. |
| Field options | `required`, `nullable`, `default`, `label`, `min`, `max`, `pattern`, `unique`, `index`, `search`, `multiple`, `slugFrom`, `taxonomy`, `media`. |
| `access` | A rule for `read`, `create`, `update` and `delete`. |
| `indexes` | `{ name, fields, unique? }`. |
| `revisions` | Keeps a copy of every write. The default is true. |
| `schemaless` | With true, you can change fields without a database migration. |
| `migrations` | Numbered steps that run once: `backfill` (`field`, `value`), `rename` (`from`, `to`), `tighten` (`field`) and `drop` (`field`). New fields need no step. |

Access rules are `public`, `authenticated`, `owner` (needs `ownership: true`), `none`, `{ permission }`, `{ where: { field: value } }`, `{ memberOf: { ... } }` or `{ any: [...] }`. An action without a rule needs the permission `<plugin>/<resource>:<action>`.

### Access through a membership

`memberOf` gives a user access to the records that another resource links them to. In this example, users see their branches and the shifts of those branches:

```json
"resources": [
  { "name": "user_branches", "fields": { "user": { "kind": "string", "required": true, "index": true }, "branch": { "kind": "reference", "target": "acme/branches", "required": true } } },
  { "name": "branches", "fields": { "name": { "kind": "string" } },
    "access": { "read": { "memberOf": { "resource": "acme/user_branches", "user": "user", "field": "branch" } } } },
  { "name": "shifts", "fields": { "branch": { "kind": "reference", "target": "acme/branches" } },
    "access": { "read": { "memberOf": { "resource": "acme/user_branches", "user": "user", "field": "branch", "match": "branch" } } } }
]
```

- `resource` is a resource of the same plugin. Its `user` field holds user IDs, and `field` names what the user belongs to.
- With `match`, the record's `match` field must have the same value as `field`. Without it, `field` must refer to the record itself.

## `collections`

Collections with URLs, an archive and a dashboard section, such as `projects` for a portfolio theme. They are stored as `cms/<name>` and hidden while the plugin is inactive. The name must be unique on the site.

## `blocks`

Block types named `<plugin>/<name>`. The `blocks` export of `ui.ts` draws them ([example](/docs/cms/blocks.md#blocks-from-a-theme-or-plugin)), or server code does ([example](/docs/cms/blocks.md#blocks-drawn-by-server-code)).

| Field | Use |
| --- | --- |
| `name`, `label` | Required. The label has at most 80 characters. |
| `description`, `icon`, `keywords` | For the block picker. The icon is a Solar icon name. At most 12 keywords. |
| `fields` | At most 16 fields: `string`, `text`, `enum`, `integer`, `number`, `boolean`, `datetime`, `json`, `richtext`. A string can have `media: true` (a file), `icon: true` or `brand: true` (a profile URL). |
| `category` | `text`, `media`, `design`, `widgets` (the default), `embeds`, `data`, `form` or `field`. |
| `common` | Offers the block everywhere, also in forms and field groups. |
| `children` | `{ allowed?, max? }`. The block can hold other blocks. |
| `parent` | The block types that can hold this block. |
| `supports` | What the Style tab offers: `color`, `spacing`, `typography`, `background`. `background: true` adds the [advanced background](/docs/cms/themes.md#backgrounds). |
| `variations` | Up to 12 presets for the picker: `{ name, label, description?, icon?, keywords?, data }`. |
| `inline`, `body` | Allows [block references](/docs/cms/block-references.md) in text. |
| `input` | `{ kind }`. The block is a form input. |
| `field` | `{ kind }`. The block is a field of a field group. |
| `server` | `true`: `context.blocks.add()` in `server.ts` draws the block. Not with `children`, `inline`, `body`, `input` or `field`. |

## `fieldGroups`

Groups of fields for collections, taxonomies, users or menu items. The ID must start with `<plugin>-`. The groups are stored when an administrator grants the plugin. They are read-only in the dashboard and stay when the plugin is disabled.

```json
"fieldGroups": [{
  "id": "shop-shipping", "title": "Shipping",
  "targets": [{ "kind": "collection", "name": "products" }],
  "blocks": [{ "_id": "weight", "type": "field/number", "data": { "label": "Weight", "name": "weight", "min": 0 } }]
}]
```

## `patterns`

Up to 24 patterns for the pattern picker. `starter` offers a pattern as a starting layout for new entries. Set `synced: true` for a synced pattern.

```json
"patterns": [{
  "slug": "pricing-row", "title": "Pricing row", "starter": ["pages"],
  "blocks": [{ "_id": "cols", "type": "core/columns", "data": {}, "children": [
    { "_id": "c1", "type": "core/column", "data": {}, "children": [{ "_id": "p1", "type": "core/pricing", "data": { "name": "Free", "price": "$0" } }] },
    { "_id": "c2", "type": "core/column", "data": {}, "children": [{ "_id": "p2", "type": "core/pricing", "data": { "name": "Pro", "price": "$29", "highlighted": true } }] }
  ] }]
}]
```

The patterns are stored when the plugin is granted or the theme is activated. The site then owns its copy, so an update does not change a pattern that the site already has.

## `editor`

Tabs and sidebar boxes for the entry editor of a collection:

```json
"editor": [{
  "collection": "products",
  "tabs": [{ "_id": "shipping", "type": "editor/tab", "data": { "label": "Shipping" }, "children": [{ "_id": "box", "type": "editor/box", "data": { "box": "group:shop-shipping" } }] }]
}]
```

A tab ID has lowercase letters, digits and single hyphens. With the plugin prefix it has at most 40 characters. `json` and `sidebar` are reserved. Use `sidebar` instead of `tabs` for sidebar blocks.

## `hooks`

The extension points that `server.ts` handles, with their versions. See [Hooks](/docs/cms/hooks.md).

```json
"hooks": [
  { "point": "cms.resource.before-write", "version": 1 },
  { "point": "shop.order-placed", "version": 1 }
]
```

An optional `priority` (-1000 to 1000, default 10) sets the place of an [isolated](/docs/cms/plugins.md#where-server-code-runs) plugin among other plugins.

## `provides`

[Extension points of your own](/docs/cms/hooks.md#points-a-plugin-provides), named `<plugin>.<name>`:

```json
"provides": [
  { "point": "shop.order-placed", "kind": "action", "version": 1, "timeoutMs": 10000, "description": "An order was placed." }
]
```

`kind` is `action` or `filter`. `timeoutMs` is 1 to 600,000, and the default is 5,000.

## `permissions`

```json
"permissions": {
  "resources": { "cms/posts": ["read"], "cms/pages": ["read", "update"] },
  "network": ["api.example.com", "*.stripe.com"],
  "define": ["support-desk:triage"],
  "files": true, "mail": true, "jobs": true, "cache": true, "ai": true, "payments": true,
  "users": ["read", "write"],
  "secrets": ["STRIPE_SECRET_KEY"]
}
```

| Field | Allows | Grant |
| --- | --- | --- |
| `resources` | Actions on resources of others. | `resource:<id>:<action>` |
| `network` | Hosts for `context.fetch`. | `network:<host>` |
| `define` | Your own permissions, `<plugin>:<name>`, for roles. | None |
| `files`, `mail`, `jobs`, `cache`, `ai`, `payments` | The [capability](/docs/cms/plugins.md#capabilities) of that name. | `capability:<name>` |
| `users` | `read` lists members with their emails and roles. `write` creates members. | `users:<action>` |
| `secrets` | Environment variables for `context.secrets`. | `secret:<NAME>` |
| `unrestricted` | Everything. See the [warning](/docs/cms/plugins.md#unrestricted-access). | `capability:unrestricted` |

Every plugin also needs `plugin:enabled`, and each entry in `hooks` needs `hook:<point>`. A manifest with only a `theme` needs no grant.

These secret names are reserved: `ROMEDB_*`, `APP_*`, `CMS_*`, `CLOUDFLARE_*`, `SMTP_*`, `S3_*`, `TURNSTILE_*`, `OAUTH_*`, `COSSACK_*`, `MAIL_FROM`, `EMAIL`, `AI`, `DB`, `KV`, `R2` and `STORAGE`.

## `ui`

Links in the dashboard and on the site:

```json
"ui": { "slots": { "dashboard.nav": [{ "label": "Support", "href": "/dashboard/support", "permission": "support-desk:triage" }] } }
```

| Slot | Place |
| --- | --- |
| `dashboard.nav` | The navigation. A link can also have an `icon`. |
| `dashboard.overview` | The overview page. |
| `dashboard.taskbar` | The bar at the bottom of the dashboard. |
| `site.taskbar` | The bar that signed-in users see on the site. |

`label` has at most 60 characters. `href` is a path on the same site. `permission` hides the link from users without it.

## `commands`

```json
"commands": [{
  "name": "close-all",
  "description": "Close every open ticket.",
  "permission": "support-desk:triage",
  "options": { "reason": { "type": "string", "description": "Why the tickets close." } }
}]
```

Run it as `cossack <plugin>:<name> --<option> <value>`. The type of an option is `string`, `number` or `boolean`, and it can be `required`. See [Commands](/docs/cms/plugins.md#commands).

## `roles`

Up to 10 roles that the CMS creates when the plugin is granted:

```json
"roles": [
  { "id": "acme-manager", "name": "Manager", "permissions": ["cms:dashboard", "acme:approve", "acme/*"] }
]
```

The ID starts with `<plugin>-`. A role can hold `cms:dashboard`, `cms:upload` and the plugin's own permissions. The CMS does not change a role that already exists.

## `schedules`

Up to 20 jobs that run on a schedule. They need `permissions.jobs`:

```json
"schedules": [{ "name": "digest", "cron": "0 8 * * *", "description": "Email the day's open tickets." }]
```

Handle the job with `context.jobs.handle('digest', …)`. `cron` has five fields in UTC. For the day of the week, 1 is Sunday and 7 is Saturday, as on Cloudflare. You can also use names such as `MON`. If the site does not run for a while, missed runs become one run, or none after an hour.

## `theme`

Makes the plugin a theme. See [Themes](/docs/cms/themes.md#the-manifest).

## `translations`

The languages of a language pack, such as `["vi", "pt-br"]`. At most 50. See [Language packs](/docs/cms/languages.md#language-packs).
