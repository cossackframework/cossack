---
title: 'Management API, CLI and MCP'
description: 'Manage a CMS site from a script or an agent: the API under /api/cms, the cossack cms commands and the MCP server.'
---

# Management API, CLI and MCP

You can manage a CMS site without the dashboard in three ways:

- The management API under `/api/cms/`.
- The `cossack cms` commands, which call the API from a terminal.
- The MCP server at `/api/cms/mcp`, for clients such as Claude and Cursor.

All three sign in with an application password.

## Signing in

An application password (`cms_<id>.<secret>`) belongs to a user and acts with the roles of that user. Create one under Profile → Application passwords, or let the CLI create it:

```bash
cossack cms login --url https://example.com
```

The CLI asks for your email and password, and stores the new application password in `~/.config/cossack/cms-logins.json`. `cossack cms logout` revokes it and removes it from the file.

| `login` option | Use |
| --- | --- |
| `--email` | The account. The CLI also reads `CMS_EMAIL` and `CMS_PASSWORD`. |
| `--code` | The code of the second factor. |
| `--name` | The name of the application password. The default is the name of the machine. |
| `--scope read` | A password that can only read. Writes answer 403. |
| `--expires 90` | The number of days until the password ends. |
| `--token cms_…` | Store a password that you created in the dashboard. |

The CLI looks for each value in this order:

| Value | Sources |
| --- | --- |
| Address | `--url`, `COSSACK_CMS_URL`, the project's `APP_URL` (`.env` or `.dev.vars`), the current login |
| Site | `--site`, `COSSACK_CMS_SITE`, the site of the login |
| Password | `COSSACK_CMS_TOKEN`, the login for the address and site, the network login for the address |

In CI, set `COSSACK_CMS_URL` and `COSSACK_CMS_TOKEN`.

The CLI sends credentials only over HTTPS or to this machine (`localhost`, `127.x`, `::1`, `0.0.0.0`). For another development host, such as `myapp.test` or a LAN address, pass `--allow-http` or set `COSSACK_CMS_ALLOW_HTTP=1`. If only the project's `.env` names the address, confirm it with `--url` or `COSSACK_CMS_URL` before you use a password, token or recovery code from the shell.

## Recovery mode

Use recovery mode when an administrator forgot the password and the site cannot send email.

1. Set `CMS_RECOVERY_CODE` in the site's environment to a random value of at least 16 characters, for example from `openssl rand -hex 24`. On Workers, add `CMS_RECOVERY_CODE: bindings.secret()` to `cloudflare.config.ts`, [set the value](/docs/deployment.md#variables-and-secrets), and deploy. On Node, use `.env`.
2. Run the command:

   ```bash
   cossack cms password reset --email you@example.com
   ```

3. Open the link that it prints and choose a new password. The link works for one hour.
4. Remove `CMS_RECOVERY_CODE`.

Add `--second-factors` to also remove the authenticator app, recovery codes and passkeys of the account. Reset a network account on the network host.

The command calls `POST /api/cms/recovery` with `Authorization: Bearer <code>` and `{ email, secondFactors? }`. The answer is `{ email, resetUrl, expiresAt, secondFactorsCleared }`. Errors are 403 (no code is set, or it is too short), 401 (wrong code), 404 (no active account) and 429 (more than five tries from one address in 15 minutes).

## Sites of a network

On a [network](/docs/cms/multisite.md), add `--site <id>` to a command. `main` is the main site. In API requests to the network host, send the `X-Cossack-Site: <id>` header. The MCP endpoint also takes `?site=<id>`.

The password of a network account works on every site that the account belongs to. The password of a site account works only on its site.

## The CLI

```bash
cossack cms <command> [args] [--url …] [--site …] [--json]
```

| Command | Use |
| --- | --- |
| `login`, `logout`, `whoami` | Sign in, sign out, show the current user. |
| `mcp` | Print the configuration for an MCP client. |
| `password reset --email <email> [--second-factors]` | [Recovery mode](#recovery-mode). |
| `import wxr <file> [--posts <collection>] [--pages <collection>] [--no-media] [--no-comments] [--dry-run]` | [Import from WordPress](#import-from-wordpress). |
| `collections list`, `collections schema <collection>` | List content types, or get the JSON Schema of one. |
| `types [--out <file>]` | Write the [types of your records](#typed-records) to `src/cms-types.d.ts`. |
| `entries list <collection>` | List entries. Options: `--status` (`draft`, `pending`, `scheduled`, `published`, `trash`, `any`), `--q`, `--term categories:news`, `--filter field=value`, `--locale`, `--page`, `--per-page`, `--format html`. The default is published entries. |
| `entries search <words…>` | Search published entries. Options: `--collection`, `--locale`, `--page`, `--per-page`. |
| `entries get <collection> <id\|slug>` | Get one entry. |
| `entries create <collection>` | Create an entry from `--data` and `--set`. |
| `entries update <collection> <id>` | Change fields. Without `--rev`, the CLI reads the current revision first. |
| `entries publish <collection> <id> [--at <time>]` | Publish now, or at an ISO 8601 time. |
| `entries unpublish`, `entries trash <collection> <id>` | Move back to draft, or to the trash. |
| `entries revisions <collection> <id>`, `entries revision <collection> <id> <n>`, `entries revert <collection> <id> <n>` | List, read or restore revisions. |
| `entries delete <collection> <id> --yes` | Delete permanently. |
| `notes list [<collection> <id>]`, `notes add <collection> <id> --body …` | [Notes](/docs/cms/notes.md). `--target field:title` sets the place, `--quote` the quoted text and `--reply-to` the thread. |
| `notes resolve\|reopen\|edit\|delete <noteId>` | Change a note. |
| `users list\|get\|create\|update\|delete`, `roles list` | Users: `--email`, `--password`, `--name`, `--status`, `--role`. Repeat `--role` to give the complete list. |
| `settings get [group]`, `settings set <group> --set field=value` | Read and write settings. |
| `settings export [--out file]`, `settings import --data @file` | Transfer settings as [JSON](/docs/cms/settings.md). |
| `cache purge [--tag <tag>] [--path <url>]` | Purge the [cache](/docs/cms/cache.md): every page, or only the given tags and URLs. |
| `taxonomies list`, `terms list\|get\|create\|update\|delete <taxonomy>` | Terms: `--name`, `--slug`, `--parent`, `--description`. |
| `media list [--q --kind image --page --per-page]`, `media upload <file…>`, `media update <id>` | Media files. `update` takes `--alt`, `--title`, `--caption` and `--description`. |
| `themes list`, `themes activate <name>` | Themes. |
| `plugins list`, `plugins grant <name>`, `plugins revoke <name>` | Plugins. You can grant unrestricted access only in the dashboard. |
| `menus list\|get\|create\|update\|delete` | Menus: `--name`, `--data` (the complete items tree), `--location` (the complete list). |
| `locations list`, `locations set <location> <menuId>`, `locations clear <location>` | The menu at each theme location. |
| `areas list\|get <name>`, `areas set <name> --data '{"blocks":[…]}'`, `areas reset <name> --yes` | Widget areas. `set` replaces all blocks. `reset` goes back to the theme's defaults. |
| `sites list\|get\|create\|archive\|restore\|delete` | Sites of a network, for network admins on the network host. Example: `sites create Blog --host blog.example.com`. |

Values:

- `--set` reads JSON values (`--set menuOrder=3`, `--set tags='["a"]'`). Any other value is text. `--set a.b=value` sets a nested value.
- `--data` takes JSON, `@file`, or `@-` for stdin.
- Deletes need `--yes`.

```bash
cossack cms entries create posts --set title="Hello" --set status=draft --data @body.json --json
cossack cms entries publish posts 019a… --at 2026-12-01T09:00:00Z
cossack cms settings set general --set siteTitle="My site" --site blog
cossack cms menus create "Main" --location primary --data @menu.json
```

With `--json`, `data` holds the answer of the API, and errors have a code: `COSSACK_CMS_UNAUTHENTICATED`, `COSSACK_CMS_FORBIDDEN`, `COSSACK_CMS_NOT_FOUND`, `COSSACK_CMS_CONFLICT` (an old `--rev`), `COSSACK_CMS_INVALID` or `COSSACK_CMS_LOGIN_REQUIRED`.

### Typed records

`cossack cms types` writes `src/cms-types.d.ts` with the fields of every content type that you can read, also the ones that you made in the dashboard. Run it again after a change, and commit the file.

```typescript
const posts = this.c.get('cms').resource('cms/posts');
const post = await posts.get(id, { principal });
post?.title;    // string
post?.titel;    // error: no such field
await posts.create({ title: 'Hello' }, { principal });
```

`RecordOf<'cms/posts'>` from `@cossackframework/cms` is the type of one record. Without the file, a field has the type `unknown`. A field that the principal cannot read is missing from the record.

### Import from WordPress

In WordPress, open Tools → Export, choose All content, and download the file. Then:

```bash
cossack cms import wxr ./wordpress.xml --dry-run
cossack cms import wxr ./wordpress.xml
```

- Posts and pages become entries with their dates, categories, tags, passwords, excerpts, featured images, and the descriptions from Yoast SEO or Rank Math.
- Content becomes blocks. Text becomes Rich text blocks. Images, galleries, columns, buttons, embeds, code and files become the block of the same kind. HTML that has no block becomes a Custom HTML block.
- Media files are downloaded from the old site, so keep it online until the import is done. `--no-media` leaves them there.
- Comments keep their author, date, replies and status. Spam, trash and pingbacks are left out. `--no-comments` leaves out all comments.
- An author becomes the author of an entry if a user has the same email address. Create the users first.
- An old permalink that differs from the new address becomes a redirect, and links between posts become relative.

`--dry-run` writes nothing and lists what will not fit, such as a shortcode. The import writes `<file>.import.json` next to the export. If the import stops, run it again and it continues. Delete that file to start again.

Your user needs permission to upload files and moderate comments, and to post HTML if the content has Custom HTML blocks.

### Menu data

The `items` of a menu are a tree. Each item has a `kind` (`link`, `entry`, `archive`, `term` or `heading`), a target, and optionally a `label`, `description`, `panel` (the ID of a synced pattern) and `children`. An item with headings or a panel opens as a [mega menu](/docs/cms/menus.md#mega-menus).

```json
{ "items": [
  { "kind": "link", "label": "Products", "url": "/products", "panel": "<pattern id>", "children": [
    { "kind": "heading", "label": "By team", "children": [
      { "kind": "link", "label": "Sales", "url": "/sales", "description": "Close deals faster" } ] } ] },
  { "kind": "archive", "collection": "posts" }
] }
```

## The MCP server

Each site serves MCP over Streamable HTTP at `POST /api/cms/mcp`. It accepts only an application password. `cossack cms mcp` prints the configuration for the current login, and `--format claude` prints the command:

```bash
claude mcp add --transport http cms-example-com "https://example.com/api/cms/mcp" --header "Authorization: Bearer cms_…"
```

```json
{ "mcpServers": { "cms-example-com": { "type": "http", "url": "https://example.com/api/cms/mcp", "headers": { "Authorization": "Bearer cms_…" } } } }
```

The tools do the same work as the API. Start with `get_site`. A password with the `read` scope sees only the tools that read. A refused call returns an `isError` result with the `code` of the API.

## The API

Requests and answers are JSON. Visitors can read published entries. Writes need an application password, or a session with a same-origin request.

Errors are `{ error, code, fields? }`:

| Code | Status |
| --- | --- |
| `CMS_UNAUTHENTICATED` | 401 |
| `CMS_FORBIDDEN` | 403 |
| `CMS_NOT_FOUND` | 404 |
| `CMS_CONFLICT` | 409 |
| `CMS_VALIDATION` | 422, or 400 for a malformed body |
| `CMS_UNAVAILABLE` | 503 |

### Entries

`…` stands for `/content/<collection>`.

| Method and path | Use |
| --- | --- |
| `GET …` | List entries. See the parameters below. |
| `POST …` | Create an entry. |
| `GET …/<id\|slug>` | Get one entry. `?preview=<token>` opens a preview link. |
| `GET …/<id\|slug>/blocks/<blockId>` | Get one block by its ID, nested blocks included. |
| `PATCH …/<id>` `{ rev, …fields }` | Change an entry. `rev` (or `If-Match`) is the revision that you read. Without it the answer is 428, and with an old one it is 409. |
| `DELETE …/<id>?rev=` | Delete an entry. |
| `POST …/<id>/publish` `{ at?, rev? }`, `POST …/<id>/unpublish` `{ rev? }` | Publish, schedule (`at`), or move back to draft. |
| `GET …/<id>/revisions`, `GET …/<id>/revisions/<n>`, `POST …/<id>/revisions/<n>/restore` | Revisions. |
| `GET …/<id>/notes`, `POST …/<id>/notes`, `PATCH /notes/<noteId>`, `DELETE /notes/<noteId>`, `GET /notes?status=open` | [Notes](/docs/cms/notes.md). |
| `GET /export/<collection>` | Every entry that you may read, as `{ collection, exportedAt, items }`. |
| `POST /import/<collection>` | Create entries from a JSON list or an export. An entry with an existing `id` or slug is updated. The answer is `{ created, updated, failed }`. |

Parameters of the list: `status`, `q`, `term`, `locale`, `filter[field]`, `sort` (`field` or `field:desc`), `fields` (`title,slug`), `page`, `perPage` (default 10, at most 100) and `format=html`. A filter or sort on a protected field can read at most 1,000 matches. The answer then has `truncated: true`. Pages reach the first 10,000 entries, and a later page gives a 422 error. Use the export to read more.

### Site content

| Method and path | Use |
| --- | --- |
| `GET /search?q=&collection=&locale=&page=&perPage=` | Search the site as a visitor: `{ items: [{ collection, id, title, url, snippet }], page, next, loose }`. The last word matches as a prefix. `loose` is true when no entry has all the words. |
| `GET /collections`, `GET /schema/<collection>`, `GET /taxonomies` | Content types, a JSON Schema, taxonomies. |
| `GET\|POST /terms/<taxonomy>`, `GET\|PATCH\|DELETE /terms/<taxonomy>/<id>` | Terms. |
| `GET /media?q=&kind=&page=&perPage=`, `POST /media` (multipart `file`), `PATCH /media/<id>` `{ title?, alt?, caption?, description? }` | Media. `kind` is `image`, `video`, `audio`, `document` or `archive`. |
| `POST /uploads` `{ name, type, size }`, `PUT /uploads/<id>`, `POST /uploads/<id>/complete` | Upload in three steps. The first answer says where to send the bytes: `{ id, url, method, headers, direct }`. |
| `GET /comments?collection=&entry=`, `POST /comments` | Approved comments of an entry, or a new comment. |
| `GET /comments/queue?status=&q=&page=&perPage=`, `PATCH /comments/<id>` `{ status }`, `DELETE /comments/<id>` | Moderate comments. |
| `POST /comments/import` `{ collection, entry, comments: [{ key?, parent?, authorName?, authorEmail?, authorUrl?, content, status, createdAt }] }` | Add up to 100 comments from another system with their dates. `parent` is the `key` or the ID of another comment. Returns `{ ids, errors }`. Needs the permission to moderate comments. |
| `GET /forms/<slug>`, `POST /forms/<slug>` | The inputs of a form, or a new submission. |
| `GET /forms/<slug>/submissions?status=&q=&limit=&after=`, `GET /forms/<slug>/submissions/export` | Submissions, or a CSV file. Needs `cms:submissions`. |
| `GET /menus/<location>` | The menu at a location, as visitors see it. |

### Administration

| Method and path | Use |
| --- | --- |
| `GET /me` | The user, roles, permissions, site and network state. |
| `GET /me/tokens`, `POST /me/tokens` `{ name, scope, expiresInDays? }`, `DELETE /me/tokens/<id>` | Application passwords. `POST` needs a session and returns the token once. `expiresInDays` is 1 to 3650. |
| `GET /users`, `POST /users`, `GET\|PATCH\|DELETE /users/<id>`, `GET /roles` | Users. Needs `cms:users`. Change your own email and password in the dashboard. |
| `GET\|PUT /settings`, `GET\|PATCH /settings/<group>` | Settings. |
| `POST /cache/purge` `{ tags?, urls? }` | Purge the cache. |
| `GET /redirects?q=&page=&perPage=`, `POST /redirects` `{ source, target, status?, note? }` | Redirects. `status` is 301, 302, 307, 308 or 410. |
| `GET /webhooks`, `POST /webhooks` `{ name, url, events, collections?, active? }`, `DELETE /webhooks/<id>` | [Webhooks](#webhooks). `POST` returns the signing secret once. |
| `GET /appearance/themes`, `POST /appearance/themes/<name>/activate` | Themes. |
| `GET\|POST /appearance/menus`, `GET\|PATCH\|DELETE /appearance/menus/<id>` | Menus: `{ name, items, locations }`, with `rev` on a change. |
| `GET /appearance/locations`, `PATCH /appearance/locations/<location>` `{ menu }` | The menu at each location. `null` removes it. |
| `GET /appearance/areas`, `GET\|PUT\|DELETE /appearance/areas/<name>` | Widget areas. `PUT` takes `{ blocks, rev }`. `rev` is 0 while the area shows the theme's defaults. |
| `GET /plugins`, `POST /plugins/<name>/grant`, `POST /plugins/<name>/revoke` | Plugins. A plugin that asks for unrestricted access answers 409. |
| `POST /commands/<plugin>/<command>` `{ input }` | Run a [plugin command](/docs/cms/plugins.md#commands). |
| `GET\|POST /network/sites`, `GET\|PATCH /network/sites/<id>` `{ status }` | Sites, for network admins on the network host. |

### Sessions

`POST /api/auth/session` `{ email, password, code?, turnstile? }` signs in with a session cookie, and `DELETE /api/auth/session` signs out. Use an application password where you can, because this request can fail with 401 `{ twoFactorRequired: true }`, 403 `CMS_BOT_CHECK` or 429 `CMS_RATE_LIMITED`. If the site requires two-step sign-in, a session without a second factor gets 403 `CMS_SECOND_FACTOR_REQUIRED` from the API.

## Webhooks

A webhook sends events to a URL. Create one under Tools → Webhooks or with `POST /webhooks`.

Events: `entry.created`, `entry.updated`, `entry.published`, `entry.unpublished`, `entry.deleted`, `form.submitted`, `note.created`, `note.resolved` and `payment.completed`.

Each delivery is a JSON `POST` with `{ event, eventId, at, collection?, entry?, form?, submission?, note?, … }`. A delivery can arrive more than once with the same `eventId`. The headers are `X-Cossack-Event`, `X-Cossack-Delivery`, `X-Cossack-Timestamp` and `X-Cossack-Signature: sha256=<hex>`. The signature is the HMAC-SHA256 of `<timestamp>.<body>` with the secret of the webhook. Check it before you trust the body:

```ts
import { verifyWebhookSignature } from '@cossackframework/cms/server';

const valid = await verifyWebhookSignature(secret, timestamp, body, signature);
```

Answer with a 2xx status within ten seconds. A failed delivery is retried five times, after 1 minute to 12 hours. Tools → Webhooks shows the last deliveries and can send a test `ping`.
