# @cossackframework/dashboard

The sign-in pages and the dashboard of a Cossack project that uses the database ORM. The package serves `/auth/*` and `/dashboard/*`, so your project holds no copy and gets fixes with `cossack upgrade`.

```bash
cossack add auth        # only the sign-in pages
cossack add dashboard   # also the dashboard
```

Your project keeps:

| File | Use |
| --- | --- |
| `src/dashboard.config.ts` | Sign-in methods, OAuth providers, dashboard modules, your own screens in the navigation, the page after sign-in. |
| `src/models/`, `src/migrations/`, `src/seeders/` | Users, sessions, roles and OAuth accounts. |
| `src/stores.client.ts` | Client stores. |

To replace a page, add a file at the same path under `src/pages/`, or copy the original with `cossack eject dashboard <path>`.

See the [authentication guide](https://github.com/cossackframework/cossack/blob/master/docs/authentication.md) and [routes from a package](https://github.com/cossackframework/cossack/blob/master/docs/routing.md).
