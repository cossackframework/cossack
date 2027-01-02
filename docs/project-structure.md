---
title: "Project Structure"
description: "The folders and files of a Cossack project."
---

# Project Structure

```
├── src
│   ├── bootstrap/middlewares.ts   Middleware for every request
│   ├── client/entry-client.ts     Browser entry
│   ├── components/                Shared components
│   ├── config/                    Configuration, read with config()
│   ├── middlewares/               Middleware definitions
│   ├── pages/                     Pages and layouts
│   ├── services/                  Business logic for dependency injection
│   ├── tests/                     Tests for `pnpm test`
│   ├── App.ts                     Component around all pages
│   ├── env.d.ts                   Types of the bindings
│   ├── index.ts                   Server entry, calls createApp()
│   ├── root.ts                    HTML document template
│   ├── style.css                  Global styles
│   └── vite-env.d.ts
├── public/                        Static files
├── .dev.vars                      Local secrets (Node.js: .env)
├── AGENTS.md                      Guide for coding agents
├── cloudflare.config.ts          Cloudflare only: the Worker and its bindings
├── package.json
├── tsconfig.json
├── vite.config.ts
└── vitest.config.ts
```

`components`, `middlewares` and `services` do not exist in a new project. `cossack generate` and the features create them.

`package.json#cossack` records the runtime and the features of the project. The sign-in pages, the dashboard and the CMS are not in `src`, because they are served from their packages.

`vite.config.ts` contains only `export default cossackApp()`. See [Vite plugins](/docs/vite-plugins.md) for its options.

Import files from `src` with the `@/` alias, for example `import { User } from '@/models'`.

See also [Routing](/docs/routing.md), [Services](/docs/services.md), [Middlewares](/docs/middlewares.md), [Configuration](/docs/config.md) and [Customizing the HTML Template](/docs/customizing-html-template.md).
