# Dashboard, CMS and tenants

These run from packages. Do not create files under `src/pages/auth/`, `src/pages/dashboard/` or `src/dashboard/` for them.

## Dashboard

```bash
cossack add dashboard                          # every module, and auth
cossack add dashboard --features users,roles   # users, sessions, settings, roles
```

`src/dashboard.config.ts` exports `dashboard: DashboardConfig`:

| Key | Sets |
|---|---|
| `authMethods` | `credentials`, `magic-link`, `oauth` |
| `oauth` | `github`, `google`, `gitlab`, `facebook`, `microsoft` |
| `modules` | Dashboard modules. Pages of other modules answer 404 |
| `dashboard: false` | Sign-in without a dashboard |
| `redirectAfterLogin` | The page after sign-in. `AUTH_REDIRECT_AFTER_LOGIN` replaces it |
| `navigation` | Your own pages in the dashboard menu |
| `registration` | `open`, `verifyEmail`, `approve`, `defaultRole` |
| `tenants` | One database per organization |

## Tenants

`tenants: { enabled: true }` gives each organization its own database at `<slug>.<APP_URL host>` or its own domain. Models need no change. To read the main database, use `accounts()` and `currentTenant()` from `@cossackframework/dashboard/app/tenants`. See `docs/tenants.md`.

## CMS

```bash
cossack add cms        # or: cossack create my-site --features cms
```

The CMS stores its data in RomeDB and cannot be combined with `examples`. The project keeps `src/cms.config.ts` (`storage`, `resources`, `modules`, `options`) and `src/plugins/<name>/`. `storage` comes from `@cossackframework/cms/storage/cloudflare` or `@cossackframework/cms/storage/node`.

To change the CMS, use a plugin, `src/cms.config.ts` or a child theme. Eject a page only when those are not enough.

`cossack cms <command>` manages a running site, after `cossack cms login --url <site>`. Each site also has an MCP server. See `docs/cms/index.md`, `api.md`, `plugins.md` and `themes.md`.
