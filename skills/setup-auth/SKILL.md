---
name: setup-auth
description: Set up sign-in in a Cossack app with `cossack add auth`. Use when the user asks for login, registration, OAuth or user accounts.
disable-model-invocation: true
user-invocable: true
---

# Set up sign-in

`@cossackframework/dashboard` serves the sign-in pages. Do not create login pages or `src/auth.ts` in the project.

## Limits

- Work in the project folder and on the local development database only. Do not deploy, and do not run a migration on a production or remote database. Give the user those commands instead.
- Do not ask for secrets in the chat, print them, or write them in a file that Git tracks. Name each variable and let the user set its value.

## 1. Add it

Ask the user which sign-in methods they want, and whether they want the dashboard. Run the command with `--dry-run` first, show the user the files that it changes, and continue when they agree.

```bash
cossack add auth
cossack add auth --auth-methods credentials,oauth --oauth github,google
cossack add dashboard --features users,roles       # sign-in and the dashboard
```

| Option | Values |
|---|---|
| `--auth-methods` | `credentials`, `magic-link`, `oauth` |
| `--oauth` | `github`, `google`, `gitlab`, `facebook`, `microsoft` |
| `--database` | Used if the project has no database yet. See `database.md` in `cossack-best-practices` |
| `--features` | Only with `add dashboard`: `users`, `sessions`, `settings`, `roles` |
| `--dry-run`, `--force`, `--yes` | Preview, overwrite, accept the defaults |

This also adds `ui` and `database` if they are missing.

## 2. Configure it

- Settings: `src/dashboard.config.ts` holds `authMethods`, `oauth`, `modules`, `redirectAfterLogin`, `registration` and more. Add your own models in `src/models`. To add a field to an account, extend `User` from `@cossackframework/database/tables`.
- Database: run `pnpm run migrate` for the local one. Only the user deploys. On D1, their first deployment creates the production database.
- OAuth: the user sets `OAUTH_SECRET`, and `<PROVIDER>_CLIENT_ID` and `<PROVIDER>_CLIENT_SECRET` for each provider. The callback is `/auth/<provider>/callback`.
- Email: password resets, sign-in links and email confirmation need the `EMAIL` binding, `MAIL_FROM` and `APP_URL`.
- First account: the user sets `SETUP_CODE`, opens `/auth/setup` and chooses the password. The seeder with `ADMIN_EMAIL` and `ADMIN_PASSWORD` is for local data. Never deploy with the default password.

To change a page, run `cossack eject dashboard /auth/login`.

## 3. Use the user

```typescript
render() {
    return this.user ? html`<p>Signed in</p>` : html`<a href="/auth/login">Sign in</a>`;
}
```

- The browser gets only `this.user.id`. Copy other values into `@State` on the server.
- Protect pages with a guard in `@Page({ middlewares })`.
- In each `@Server()` method, take the user from `this.user`, never from an argument, and check access to the record.

See `auth.md` in `cossack-best-practices`, also for sign-in without the dashboard package.

## 4. Verify

1. `cossack typecheck` passes.
2. `pnpm run migrate` finishes without errors on the local database.
3. `/auth/register` creates an account, and sign-in leads to `redirectAfterLogin`.
4. A signed-out visit to `/dashboard` leads to `/auth/login`.
