---
title: "Routing in Cossack"
description: "Create routes from the files and folders in src/pages."
---

# Routing in Cossack

Every page file in `src/pages` is a route. The path of the file is the URL.

| File in `src/pages` | URL |
| --- | --- |
| `index.ts` | `/` |
| `about/index.ts` | `/about` |
| `users/[id]/index.ts` | `/users/42` |
| `docs/[...path]/index.ts` | `/docs/guide/first-steps` |
| `posts/[[id]]/index.ts` | `/posts` and `/posts/42` |
| `(auth)/login/index.ts` | `/login` |

A page is always the `index.ts` of a folder. A file such as `about.ts` with a page in it fails with `COSSACK_PAGE_FILE_FLAT`, and the message names the new path. A file that exports `GET` or another method is an [API route](./api-routes.md), and it needs no folder.

Files ending in `.md` and `.mdx` are routes too, after [`cossack add markdown`](./markdown.md), with or without a folder. These are not routes: `layout.ts`, `loading.ts`, `*.d.ts`, tests (`*.test.*`, `*.spec.*`), and the folders `__tests__`, `__fixtures__` and `fixtures`.

## Parameters

Read a parameter with `this.c.req.param('id')`. A `[...path]` segment matches one or more segments.

If more than one route matches, a fixed name wins over a parameter, and a parameter wins over a catch-all. So `users/new/index.ts` answers `/users/new` before `users/[id]`.

### Optional Segments

Double brackets make the last segment optional. The parameter is `undefined` when the URL does not have it:

```ts
// src/pages/posts/[[id]]/index.ts
@Page()
export default class PostsPage extends Cossack {
  render() {
    const id = this.c.req.param('id');
    return id ? html`<article>Post ${id}</article>` : html`<ul>All posts</ul>`;
  }
}
```

- If `posts/index.ts` also exists, it answers `/posts`.
- `posts/[id]/index.ts` and `posts/[[id]]/index.ts` together fail with `Duplicate page route`.
- Only the last segment can be optional, and only one. `[[...slug]]` is not possible. Use `[...slug]` with an `index.ts` next to it. Other forms fail with `COSSACK_ROUTE_PATTERN_UNSUPPORTED`.
- For static generation, `generateStaticParams` returns `{}` for the URL without the segment.

## Route Groups

A folder name in parentheses is not part of the URL. Use it to give some pages their own layout.

```
src/pages/
├── layout.ts            Wraps everything
├── index.ts             /
└── (auth)/
    ├── layout.ts        Wraps login and register
    ├── login/index.ts   /login
    └── register/index.ts   /register
```

See [Layouts](./layouts.md). For code around all pages, such as a theme, use [`src/App.ts`](./app-component.md).

## Reserved paths

Cossack answers these paths itself, so the build fails if a page or an API route uses one:

| Path | Used for |
| --- | --- |
| `/crpc` (only this path) | Server calls |
| `/upload` (only this path) | Server calls with files |
| Everything below `/sse/` | Server-Sent Events |
| Everything below `/ws/` | WebSockets |
| `/assets` and everything below it | Build output ([details](./deployment.md#static-assets-and-authentication)) |

The error code is `COSSACK_TRANSPORT_ROUTE_RESERVED`, except for `/assets`. In development, you see only a warning. A route such as `[slug].ts` is allowed, but it does not receive these paths.

## Typed URLs

`routes()` builds the URL of a page and checks the name and the parameters:

```ts
import { routes } from 'virtual:cossack-routes';

routes('/');
routes('/users/[id]', { id: 'alice' });
routes('/docs/[...path]', { path: ['guide', 'first steps'] });
routes('/posts/[[id]]');               // /posts
routes('/posts/[[id]]', { id: '42' }); // /posts/42
```

The name is the file path without route groups. Values are encoded for you. For query values, see [typed URL state](./url-state.md).

The types come from `.cossack/routes.ts`, which the dev server, the build and `pnpm exec cossack typecheck` write. Do not commit it. Only an older project needs to add the mapping to `tsconfig.json`:

```json
{
  "compilerOptions": {
    "paths": {
      "virtual:cossack-routes": ["./.cossack/routes.ts"]
    }
  }
}
```

If you use your own `markdownProcessor` without the `markdown` feature, add `--markdown` to `cossack routes --generate`.

A wrong value at run time throws `RouteUrlError` with one of these codes: `COSSACK_ROUTE_UNKNOWN`, `COSSACK_ROUTE_PATTERN_UNSUPPORTED` or `COSSACK_ROUTE_PARAMETER_INVALID`.

For URLs that are not pages, use `createRouteBuilder`:

```ts
import { createRouteBuilder } from '@cossackframework/core';

const link = createRouteBuilder({ user: '/users/:id', docs: '/docs/:path{.+}' } as const);
link('user', { id: 'alice' }); // /users/alice
```

## Unknown URLs

An unknown URL renders the nearest `404` page. The page of `/users/alice/missing` can be `src/pages/users/[id]/404/index.ts`, and it can read `id`. The middleware of its layouts runs first, so a guard can still refuse the request. See [Error Handling](./errors-handling.md).

## Navigation in the browser

A click on a link fetches the page and replaces the content without a reload. Layouts that both pages share keep their state. See [Links](./links.md) and [Performance](./optimizations.md).

## Inspect routes

`cossack routes` lists the routes, and `cossack check` finds conflicts. `cossack inspect routes <source path>` explains one file.

## Routes from a package

A package can serve pages, layouts, API routes, plugins and configuration to your app. The CMS works this way. Name the package in `package.json`, because an installed package serves nothing by itself:

```json
{
  "cossack": { "packages": ["@cossackframework/cms"] }
}
```

The pages of the package get the same routes and layouts as files in your own `src/pages`.

### Overriding a package file

To replace a file of the package, create a file at the same path in your project:

- A page, a layout or a loading state: the same path below `src/pages/`.
- Configuration: the same file name in `src/config/`.
- A plugin: a plugin with the same name in `src/plugins/`. It replaces the whole plugin.

The dev server and the build print each override. An overridden file no longer receives updates from the package, so use a plugin or a setting if one exists.

If two packages, or a package and a plugin, have the same route, the build fails with `COSSACK_PLUGIN_ROUTE_CONFLICT`.

### What the package needs from the application

A package can need some files in your project.

- `COSSACK_PACKAGE_HOST_MISSING`: a file is missing. Run `cossack upgrade`, which writes it.
- `COSSACK_PACKAGE_HOST_OUTDATED`: your project files are too old for the package. Make the changes that the message lists, then set `cossack.template` in `package.json` to the version in the message.

### Write a package

The package describes what it serves in its own `package.json`:

```json
{
  "exports": { "./app/*": "./app/src/*.ts" },
  "cossack": {
    "root": "app/src",
    "alias": "cms",
    "pages": ["pages/"],
    "plugins": ["plugins/default-theme/"],
    "config": ["config/cms.ts"],
    "middlewares": "cms/middleware.ts",
    "host": ["cms.config.ts"],
    "hostTemplate": "0.10.0",
    "hostSteps": { "0.10.0": ["cloudflare.config.ts: add the SEARCH binding."] },
    "hostFiles": { "0.10.0": ["src/search/"] },
    "vite": "src/vite.js"
  }
}
```

| Field | Meaning |
| --- | --- |
| `root` | The folder of the served files. The other paths start here |
| `alias` | The short name for `cossack eject` |
| `pages`, `plugins`, `config` | Files or folders to serve. A folder ends with `/` |
| `middlewares` | Middleware that runs after the list of the application |
| `host` | Modules that the application must have in `src` |
| `hostTemplate` | The oldest project template that works |
| `hostSteps` | Manual changes for each template version. The error message shows them |
| `hostFiles` | Files that `cossack upgrade` adds for each template version. It never replaces a file |
| `vite` | A module with [Vite options](./vite-plugins.md#the-preset). The path starts at the package folder |

In a served file, `@/…` imports a module of the application, which must be in `host`. Import files of the package with a relative path or with `#app/…`, which you map in `imports` of its `package.json`.
