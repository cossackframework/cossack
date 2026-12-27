# Tenants

User guide: [tenants](../docs/tenants.md), with the options, where each database is, and the limits. Code: `packages/dashboard/app/src/{tenants.ts,middlewares/tenant.ts,services/tenants.ts,auth.ts}` and `packages/database/src/tenants.ts`. CMS sites use the same tables ([cms-on-dashboard](cms-on-dashboard.md)).

## Decisions

- A database per tenant, with no `tenant_id` columns: one query without the condition would show another tenant's rows. Every database has the project's full schema, so models and pages run unchanged inside a tenant. The main database is also the main tenant's.
- The application creates the database where it can: a Durable Object on Workers with D1, a schema in PostgreSQL, a file with SQLite and RomeDB. A D1 binding per tenant would need a deploy for each.
- Off by default. Without `tenants.enabled` there is no extra work per request.
- Accounts are shared in the main database, with OAuth accounts, second factors, passkeys and application passwords. A tenant's database holds a member row in `users` under the same ID (no password), its roles and its sessions.
- A tenant can have its own accounts (`users.tenant_account`). Everything about such an account is in the tenant's database, and it signs in on that host only. It has no passkey or OAuth sign-in.
- The tenant is found by host. An unknown host answers 404. An added domain serves only after it is verified. One can be primary, and the others redirect to it.
- Network administration is a flag on the account (`users.network_admin`): every permission in every tenant. The main tenant's `admin` role does not reach other tenants.

## Scopes

The tenant middleware opens the tenant's ORM scope inside the main one, and the innermost scope wins. Account code runs in the main database through `accounts(() => …)`. In `auth.ts` every exported function runs there, while roles and membership come from the tenant. `ORM.run` can enter its own scope again in front of another ORM's scope, which `accounts()` needs.

A tenant's migrations are applied when its database is first opened in a process.

## Shared sign-in

With `tenants.signIn: 'shared'` the main host signs people in:

1. A tenant's host sends the visitor to `/auth/tenant/redirect` on the main host with a state cookie.
2. The main host makes a code that works once for 60 seconds. `tenant_handoffs` keeps its hash.
3. `/auth/tenant/callback` on the tenant's host trades it for a session of its own.

The new session's `parent_id` is the public ID of the main one, and `tenant_sessions` in the main database records which tenants a session reached. Ending one session ends the family, and rotation keeps `parent_id`. A code for a tenant's own domain is sent only after the visitor confirms, because the tenant controls that domain.
