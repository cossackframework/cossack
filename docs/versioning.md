---
title: "Versions and Public API"
description: "What stays the same between versions, and which imports you can use."
---

# Versions and Public API

From 1.0.0, Cossack follows [semantic versioning](https://semver.org). All packages have the same version.

| Release | Can contain |
| --- | --- |
| Patch (`1.0.1`) | Bug fixes and security fixes |
| Minor (`1.1.0`) | New features. Your code keeps working. |
| Major (`2.0.0`) | Changes that can need work. [Upgrading](./upgrading.md) lists them. |

A security fix can change behavior in any release if there is no other safe way.

A feature that will be removed first gets a deprecation notice in a minor release. It is removed in the next major release at the earliest.

## Release candidates

A release candidate, such as `1.0.0-rc.7`, is on the npm tag `next`:

```bash
pnpm dlx cossack@1.0.0-rc.7 upgrade --tag next
pnpm dlx cossack@1.0.0-rc.7 create my-app
```

Use the exact version. For a day after a release, pnpm can run an older version for `cossack@next`.

A release candidate can still change. It is not for production.

## Supported versions

The newest minor release gets fixes. When a new major version comes out, the last minor release of the old one gets security fixes for 6 more months.

| Tool | Versions |
| --- | --- |
| Node.js | 22, 24 and 26 |
| Hono | 5.0.5 or later |
| Vite | 8 |
| `@cloudflare/vite-plugin` | 2.2.3 or later |
| `cf` | 1.3 or later |

A minor release can drop a Node.js version after its end of life.

## Public API

These are public: the imports below, the commands and options in the [CLI documentation](./cossack-cli.md), and the behavior that this documentation describes.

Everything else is internal and can change in any release. That includes imports that are not listed, such as the ones that end in `/internal`, names that start with `_` or `__`, exports that their documentation comment marks `@internal`, the content of `.cossack/`, generated files, and the HTML that Cossack writes.

- `cossack/vite`, `cossack/vitest`, `cossack/testing`, `cossack/vitest-reporter`
- `@cossackframework/core`, `@cossackframework/core/input`, `@cossackframework/core/app-model`, `@cossackframework/core/url-state`, `@cossackframework/core/routes`, `@cossackframework/core/devtools`, `@cossackframework/core/transport-routes`, `@cossackframework/core/jobs`, `@cossackframework/core/schedules`, `@cossackframework/core/notifications`, `@cossackframework/core/storage`, `@cossackframework/core/testing`, `@cossackframework/core/testing/browser`, `@cossackframework/core/workflows`
- `@cossackframework/framework`, `@cossackframework/framework/config`, `@cossackframework/framework/cache`, `@cossackframework/framework/session`, `@cossackframework/framework/client/app`, `@cossackframework/framework/client/devtools`, `@cossackframework/framework/router`, `@cossackframework/framework/root`, `@cossackframework/framework/cors`, `@cossackframework/framework/sitemap-generator`, `@cossackframework/framework/scroll-reveal`, `@cossackframework/framework/DurableObject`, `@cossackframework/framework/SseDurableObject`, `@cossackframework/framework/vite-env`, `@cossackframework/framework/api`, `@cossackframework/framework/mcp`, `@cossackframework/framework/plugins`, `@cossackframework/framework/markdown-processor`, `@cossackframework/framework/jobs`, `@cossackframework/framework/notifications`, `@cossackframework/framework/workflows`, `@cossackframework/framework/workflows/provider`, `@cossackframework/framework/storage/r2`, `@cossackframework/framework/storage/s3`
- `@cossackframework/renderer`, `@cossackframework/renderer/server`
- `@cossackframework/node-adapter`, `@cossackframework/node-adapter/notifications`, `@cossackframework/node-adapter/storage`
- `@cossackframework/auth`, `@cossackframework/auth/turnstile`, `@cossackframework/auth/two-factor`, `@cossackframework/auth/passkeys`
- `@cossackframework/database`, `@cossackframework/database/adapter`, `@cossackframework/database/node`, `@cossackframework/database/bun`, `@cossackframework/database/cloudflare`, `@cossackframework/database/durable-object`, `@cossackframework/database/cloudflare-turso`, `@cossackframework/database/cossack`, `@cossackframework/database/tables`, `@cossackframework/database/tooling`
- `@cossackframework/romedb`, `@cossackframework/romedb/node`, `@cossackframework/romedb/cloudflare`, `@cossackframework/romedb/orm`
- `@cossackframework/ui`, `@cossackframework/ui/blocks`, `@cossackframework/ui/theme/base.css`, `@cossackframework/ui/theme/theme.css`, `@cossackframework/ui/theme/palettes.css`, `@cossackframework/ui/theme/themes/default.css`, `@cossackframework/ui/theme/themes/dark.css`, `@cossackframework/ui/theme/themes/neutral.css`, `@cossackframework/ui/theme/themes/zinc.css`, `@cossackframework/ui/theme/themes/stone.css`, `@cossackframework/ui/theme/themes/gray.css`, `@cossackframework/ui/theme/themes/slate.css`, `@cossackframework/ui/theme/themes/blue.css`, `@cossackframework/ui/theme/themes/green.css`, `@cossackframework/ui/theme/themes/red.css`
- `@cossackframework/cms`, `@cossackframework/cms/server`, `@cossackframework/cms/cloudflare`, `@cossackframework/cms/storage`, `@cossackframework/cms/storage/cloudflare`, `@cossackframework/cms/storage/node`, `@cossackframework/cms/app/cms/index`, `@cossackframework/cms/app/cms/entry`, `@cossackframework/cms/app/cms/middlewares`, `@cossackframework/cms/app/cms/guards`, `@cossackframework/cms/app/cms/worker`, `@cossackframework/cms/app/password-link`
- `@cossackframework/dashboard`, `@cossackframework/dashboard/app/tenants`, `@cossackframework/dashboard/app/middlewares/auth`, `@cossackframework/dashboard/app/middlewares/tenant`, `@cossackframework/dashboard/app/lib/permissions`, `@cossackframework/dashboard/app/lib/uuid`, `@cossackframework/dashboard/app/password-link`
- `@cossackframework/studio`
- `@cossackframework/typescript-plugin`
