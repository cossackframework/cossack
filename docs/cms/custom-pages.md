---
title: 'Your Own Pages in a CMS Project'
description: 'Add pages and API routes under src/pages, and read the CMS from them.'
---

# Your Own Pages in a CMS Project

A file under `src/pages/` is a route, as in every Cossack project. See [Routing](/docs/routing.md). A new CMS project has no `src/pages/` folder, because the CMS pages come from the package. Create the folder when you need it.

Use your own page for a screen that is not content, such as a calculator or a member area. Use a collection for content that editors manage, and a [plugin](/docs/cms/plugins.md) for something that you want to reuse.

## Where the file goes

| File | Address | Frame |
| --- | --- | --- |
| `src/pages/custom-route/index.ts` | `/custom-route` | None |
| `src/pages/(site)/custom-route/index.ts` | `/custom-route` | The header and footer of the theme |
| `src/pages/dashboard/reports/index.ts` | `/dashboard/reports` | The dashboard, for signed-in users |
| `src/pages/api/custom/titles.ts` | `/api/custom/titles` | An [API route](/docs/api-routes.md) |

- Only `/dashboard/*` requires sign-in. Every other address is public until you add a [guard](#guards).
- Your page wins over an entry with the same address.
- A file at the path of a CMS page replaces that page. The replaced page no longer gets fixes from the package.

Do not put your API routes under `/api/cms/`. The CMS uses that prefix for its own [API](/docs/cms/api.md).

## A page

```ts
// src/pages/custom-route/index.ts
import { Cossack, Page, Server, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ transport: 'http' })
export default class CustomRoute extends Cossack {
  @State() site = '';
  @State() titles: string[] = [];

  async init() {
    const cms = this.c.get('cms');
    this.site = String(await cms.settings.get('general.siteTitle'));
    const posts = await cms.resource('cms/posts').list({ limit: 10 }, { principal: this.c.get('principal') });
    this.titles = posts.records.map(record => String(record.title));
  }

  @Server()
  async count(): Promise<number> {
    return this.c.get('cms').resource('cms/posts').count({ where: { status: 'published' } }, { principal: this.c.get('principal') });
  }

  render() {
    return html`<main>
      <h1>${this.site}</h1>
      <ul>${this.titles.map(title => html`<li>${title}</li>`)}</ul>
    </main>`;
  }
}
```

A visitor sees the published posts. An administrator also sees the drafts, because the result depends on the principal that you pass.

## What the request holds

In an API route, use `c.get(…)` instead of `this.c.get(…)`.

| Read | Value |
| --- | --- |
| `this.c.get('cms')` | The CMS of the current site. |
| `this.c.get('principal')` | Who is acting, for permission checks. |
| `this.c.get('user')` | The signed-in user (`id`, `email`, `name`, `avatar`, `roles`), or `undefined`. |
| `this.c.get('site')` | The current site of a [network](/docs/cms/multisite.md). |

| CMS member | Use |
| --- | --- |
| `cms.resource(id)` | Entries and records. See below. |
| `cms.collections.all()` | The collection definitions. |
| `cms.settings.get('general.siteTitle')`, `cms.settings.all()` | [Settings](/docs/cms/settings.md). |
| `cms.menus`, `cms.taxonomies`, `cms.areas` | Menus, terms, widget areas. |
| `cms.files` | Media, or `null` without file storage. |
| `cms.search`, `cms.comments`, `cms.forms` | Search, comments, forms. |
| `cms.mail` | The mail sender, or `null`. |
| `cms.db` | The RomeDB database. It checks no permissions and runs no hooks. Use it only for your own tables. |

## Collections and entries

The ID is `cms/posts`, `cms/pages`, `cms/<name>` for a collection from the dashboard, or `<plugin>/<name>` for a resource of a plugin.

| Call on `cms.resource(id)` | Result |
| --- | --- |
| `list({ where, order, limit, offset, after }, { principal })` | `{ records, next?, more? }`. `limit` is 1 to 100, and the default is 20. |
| `get(id, { principal })` | The record or `null`. |
| `count({ where }, { principal })` | A number. |
| `create(input, { principal })` | The new record. |
| `update(id, patch, { principal, expectedRevision })` | The saved record. `expectedRevision` is the `rev` that you read. |
| `delete(id, { principal, expectedRevision })` | Nothing. |

A value in `where` means equality. You can also use `{ ne }`, `{ in }`, a range such as `{ gte, lt }`, and `{ contains }` or `{ containsAny }` for lists such as terms. A call throws an error if the principal does not have the permission.

## Guards

`requireAny()` lets in users who have at least one of the permissions. A visitor goes to the sign-in page, and a user without the permission goes to the dashboard. Server methods answer 401 or 403.

```ts
// src/pages/members/index.ts
import { Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { PERMISSIONS } from '@cossackframework/cms';
import { requireAny } from '@cossackframework/cms/app/cms/guards';

@Page({ transport: 'http', middlewares: [requireAny(PERMISSIONS.dashboard)] })
export default class Members extends Cossack {
  render() {
    return html`<h1>Members only: ${this.c.get('user')?.email}</h1>`;
  }
}
```

To test one permission in code, use `hasPermission(principal, PERMISSIONS.manageSettings)` from `@cossackframework/cms`.

For your own account pages, import `logout(c)`, `listUserSessions(c)`, `revokeSession(c, reference)` and `updateUserProfile(id, patch)` from `@cossackframework/cms/app/auth`.

## An API route

```ts
// src/pages/api/custom/titles.ts
import { defineApi } from '@cossackframework/framework/api';

export const GET = defineApi({ handler: async ({ c }) => {
  const posts = await c.get('cms').resource('cms/posts').list({ where: { status: 'published' }, limit: 10 }, { principal: c.get('principal') });
  return c.json({ titles: posts.records.map(record => record.title) });
} });
```
