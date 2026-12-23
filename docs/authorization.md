---
title: "Authorization"
description: "Protect pages, actions and records with your own role and permission checks."
---

# Authorization

`@cossackframework/auth` protects pages with roles and permissions, and records with policies. You supply the functions that decide. The signed-in user comes from your [authentication](./authentication.md) middleware (`c.get('user')`).

```ts
// src/guard.ts
import { createAuthorizer } from '@cossackframework/auth';

export const guard = createAuthorizer<User>({
    hasRole: (user, role) => user.roles.includes(role),
    hasPermission: (user, permission) => user.permissions.includes(permission),
    onUnauthorized: (c, reason) =>
        c.redirect(reason === 'unauthenticated' ? '/login' : '/403'),
});
```

| Option | Description |
| --- | --- |
| `hasRole(user, role, c)` | Whether the user has the role. Can be async. |
| `hasPermission(user, permission, resource, c)` | Whether the user has the permission. `resource` is the optional object from the check. Can be async. |
| `onUnauthorized(c, reason)` | The response for a refused request. `reason` is `'unauthenticated'` or `'forbidden'`. Default: 401 or 403 with JSON. |

A role or permission check without its function always refuses access.

## Protecting pages

Pass guards to a page or layout. All of them must pass.

```ts
import { Page, Cossack } from '@cossackframework/core';
import { guard } from '../guard';

@Page({ middlewares: [guard.requireRole('admin')] })
export default class AdminPanel extends Cossack {}
```

| Guard | Allows |
| --- | --- |
| `guard.requireUser` | Any signed-in user. |
| `guard.requireRole(...roles)` | A user with at least one of the roles. |
| `guard.requireAllRoles(...roles)` | A user with every role. |
| `guard.requirePermission(permission, resource?)` | A user with the permission. |
| `guard.requireAllPermissions(...permissions)` | A user with every permission. |

The guards of the page and its layouts run for page requests, server method calls, uploads, SSE subscriptions and WebSocket connections. Route parameters in `c.req.param()` are those of the page.

A guard on a WebSocket connection runs when it opens, not for each message. Arguments, state and query values come from the browser, so also authorize each action that reads or changes a record, as the next section shows.

## Typed resource policies

If access depends on a record, use a policy:

```ts
import { createResourcePolicy } from '@cossackframework/auth';
import { input, Server, type InputOf } from '@cossackframework/core';
import { loadPost, updateOwnedPost } from './post-repository'; // Your database code

interface User { id: string; tenantId: string; }
interface Post { id: number; ownerId: string; tenantId: string; title: string; }

const posts = createResourcePolicy<Post, User>()({
    read: ({ user, resource }) => user.tenantId === resource.tenantId,
    edit: ({ user, resource }) =>
        user.tenantId === resource.tenantId && user.id === resource.ownerId,
});
const editInput = input.object({
    id: input.number({ integer: true, min: 1 }),
    title: input.string({ required: true, maxLength: 200 }),
});
type EditInput = InputOf<typeof editInput>;

// Inside a component or service:
@Server({
    input: editInput,
    authorize: posts.action('edit', (data: EditInput, { context, signal }) =>
        loadPost(context, data.id, { signal })),
})
async edit(data: EditInput) {
    // If the record can change in between, repeat the owner check in the write.
    return updateOwnedPost(this.c, data.id, data.title);
}
```

The framework parses the input, loads the record, runs the rule, and then calls the method. Only `true` grants access, and a missing record is refused. Do not change data in rules or lookups.

| Helper | Use |
| --- | --- |
| `posts.action('edit', lookup)` | For `@Server({ authorize })`. |
| `posts.middleware('edit', lookup)` | Hono middleware for a page or API route. |
| `posts.authorize(c, 'edit', post, { signal })` | Returns the record, or throws a 401 or 403 error. |
| `posts.can(c, 'edit', post, { signal })` | `Promise<boolean>`. |
| `posts.permissions(c, post, { signal })` | All decisions, such as `{ read: true, edit: false }`. You can store them in `@State`. |

`@Server({ authorize })` protects only calls from outside. If server code calls `this.edit(...)` directly, or loads a record to show it, authorize first:

```ts
async init() {
    const post = await posts.authorize(this.c, 'read', await loadPost(this.c, this.postId));
    this.title = post.title;
    this.permissions = await posts.permissions(this.c, post);
}
```

A refused call returns `COSSACK_AUTH_UNAUTHENTICATED` (401) or `COSSACK_AUTH_FORBIDDEN` (403).

## Conditional UI in `render()`

To show or hide an element, check the permission in `init()` and keep the result in `@State`:

```ts
@Page()
export default class PostList extends Cossack {
    @State() canCreatePosts = false;

    async init() {
        this.canCreatePosts = await guard.canAsync(this.c, 'posts.create');
    }

    render() {
        return html`
            ${this.canCreatePosts
                ? html`<button @click=${this.createPost}>New Post</button>`
                : null}
        `;
    }
}
```

Do not call the guard in `render()`. It also runs in the browser, where reading the user from `this.c` throws an error.

| Helper | Returns |
| --- | --- |
| `guard.canAsync(c, permission, resource?)` | `Promise<boolean>` |
| `guard.hasRoleAsync(c, ...roles)` | `Promise<boolean>`, true for any of the roles |
| `guard.can(c, permission, resource?)` | `boolean`. Throws if `hasPermission` is async. |
| `guard.hasRole(c, ...roles)` | `boolean`. Throws if `hasRole` is async. |

They return `false` without a user. A hidden button does not protect its action, so authorize the action on the server too.
