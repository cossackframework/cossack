# Package Routes

An installed package can serve pages, plugins, config and middleware in an application without copying files. The CMS and the dashboard use this. User guide: [routes from a package](../docs/routing.md#routes-from-a-package). Code: `packages/framework/src/package-mounts.ts` and `plugin-sources.ts`.

## Declaration

The application names the packages, so installing one never adds routes by itself:

```json
"cossack": { "packages": ["@cossackframework/cms"] }
```

It is in `package.json`, not the Vite configuration, because the CLI reads it too and must not run that file. The package states what it serves:

| Field of `cossack` | Meaning |
| --- | --- |
| `root` | The served folder. The other paths are relative to it. A final slash names a folder. |
| `pages`, `plugins`, `config`, `middlewares` | What is mounted. The lists are explicit, because a package's folder can also hold files of its own development application. |
| `host` | The `@/` modules that the application must provide |
| `hostTemplate` | The oldest project template the served code works with |
| `hostSteps` | Manual changes that a template version needs, by version |
| `hostFiles` | Files that `cossack upgrade` writes when the project lacks them, by version |
| `alias` | Short name for `cossack eject` |
| `vite` | Module with the package's part of the Vite configuration ([Vite plugins](../docs/vite-plugins.md)) |

## Keys and origins

A served file `<root>/pages/<rel>` gets the route key `/src/pages/<rel>`, like an application page. Route IDs, layouts, boundaries and the client work on keys only. `PageSources.origins` maps a key to its real file and says if it came from the app, a package or a plugin.

A package page has no owner. It is not gated by a plugin, it gets the application's layouts, and SSG treats it like an application page. A plugin in a package is a normal plugin.

## Precedence

- An application file replaces the package file with the same key, and a page also replaces one with the same URL. The package's file is then not bundled. An override is always a whole file, and a plugin is replaced as a whole folder by one of the same name.
- Two packages, or a package and a plugin, with the same key are `COSSACK_PLUGIN_ROUTE_CONFLICT`.
- The dev server and the build print each override. An ejected copy also says when the package's file has changed since.

## Imports in served code

- `#app/<path>` or a relative path is package-internal. The package's own `imports` field resolves it.
- `@/<path>` is a module of the application and must be in `cossack.host`. A missing one fails with `COSSACK_PACKAGE_HOST_MISSING`.
- If the project's `cossack.template` is older than `hostTemplate`, the dev server and the build stop with `COSSACK_PACKAGE_HOST_OUTDATED` and print the steps. Raise `hostTemplate` in the same commit that needs a new project file.

## Build rules

- The registry modules are generated as explicit imports per file, not globs. Vite's glob skips `node_modules`, and an overridden file must not be in the bundle.
- A linked package and an installed one must behave the same. So the security transform, the page, config and auth stubs and the application's compile settings cover every file under a mounted root, and `server$` and realtime IDs use `<package>/<path>`, not the install path.
- Mounted packages are added to `ssr.noExternal`, and their bare imports to dependency pre-bundling.
- Module preloads use the origin's real file.
- `.cossack/routes.ts` imports a package's API module by its package specifier, so the package must export its served root (`"./app/*": "./app/src/*.ts"`).
- Tailwind does not scan `node_modules`. The scaffold writes an `@source` line per mounted package.
