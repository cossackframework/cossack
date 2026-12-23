# The dashboard application

This folder holds the sign-in pages and the dashboard that `@cossackframework/dashboard` serves. Run it with `pnpm dev:dashboard`.

- Edit `src/pages/auth/`, `src/pages/dashboard/`, `src/dashboard/`, `src/auth.ts` and the modules next to it here. Projects mount them from the package.
- `pnpm sync` writes all other files, such as models and migrations. Git ignores them.
- The CMS ships a copy of the pages and the dashboard kit, with its own `auth.ts` and services. After a change here, run `pnpm --filter @cossackframework/cms sync`.
