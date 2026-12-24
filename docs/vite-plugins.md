---
title: "Vite Plugins"
description: "The Vite preset of a Cossack project and its options."
---

# Vite Plugins

## The preset

`cossackApp` returns the whole Vite configuration. It reads the recipe and `package.json` of the project to choose the plugins for the runtime, the features, and the mounted packages.

```ts
import { cossackApp } from 'cossack/vite';

export default cossackApp({
  // options
});
```

| Option | Description |
| --- | --- |
| `runtime` | `'cloudflare'` or `'node'`. The default comes from the recipe or `package.json#cossack.runtime`, else `'cloudflare'`. |
| `root` | The project directory. The default is the working directory. |
| `configPath` | The Wrangler configuration file, if it is not the default one. |
| `plugins` | More Vite plugins. They run after the preset's. |
| `config` | More Vite configuration, or a function of `{ mode, command }`. It is merged last, so it wins. |
| `pages` | Options of `cossackPages()`, see below. |
| `ssg` | Options of [SSG](./static-site-generation.md), or `false` to turn it off. |
| `markdownProcessor` | Your own processor for [Markdown pages](./markdown.md). |
| `cloudflare`, `node` | Options of the runtime's plugin, such as `auxiliaryWorkers`. `cloudflare.config` adds to the Worker configuration. |
| `budgets` | Options of the [build budgets](./build-budgets.md). |
| `security` | Options of the security plugin, which removes server code from the client bundle. |
| `parallelBuild` | `false` builds the browser and the server code one after the other on Node. The build is slower and needs less memory. |
| `parts` | More `cossackVite` functions, see [Mounted packages](#mounted-packages). |

```ts
export default cossackApp({
  pages: { developmentTraces: true },
  ssg: { baseUrl: 'https://example.com' },
  plugins: [visualizer()],
  config: { server: { port: 4000 } },
});
```

| `pages` option | Description |
| --- | --- |
| `developmentTraces` | Turns on [development traces](./development-traces.md). |
| `templateDiagnostics` | `false` turns off the [template checks](./template.md#template-checks) in the build. |
| `deferPages` | `false` loads every page when the development server starts. By default a page loads with its first request, so an error in it appears then. |
| `capabilities` | See [Runtime capability checks](#runtime-capability-checks). |

On Workers, the development server handles `/src/*`, `/node_modules/*`, `/@vite/*`, `/@fs/*`, and `/@id/*` itself, so an application route under one of these paths does not work in development.

If your Worker exports its own `WorkerEntrypoint` class, add a service binding to it in `wrangler.jsonc`. Otherwise the development server starts the local runtime twice.

## Mounted packages

A mounted package can add its own part. `cossack.vite` in its `package.json` names a module that exports `cossackVite({ root, runtime, mode, command })`. The function returns any of `setup` (plugins that run first), `plugins`, `pages`, `cloudflare`, `pluginPolicy`, and `config`. The project's own options win over these.

## Client-only modules

Files named `*.client.ts` or `*.client.mts` run only in the browser. Use them for libraries that need `window` or `document`.

- You can import them in a component, but use the imported values only in `onMount()`, `clientInit()`, or a `@Client()` method. On the server, an access throws an error.
- A dynamic `import()` of such a file rejects on the server and keeps the library out of the server build.
- Use named or default exports. `export *` fails the build.

## Runtime capability checks

The build fails if a page needs something that the selected runtime does not have. For example, an SSE page on Cloudflare needs the `COSSACK_SSE` binding, a `durable-object` page needs `COSSACK_OBJECT`, and Node does not support `stateful: true`. The preset turns this check on in generated projects.

| Code | Cause |
| --- | --- |
| `COSSACK_CAPABILITY_BINDING_MISSING` | The Wrangler environment lacks a binding. |
| `COSSACK_CAPABILITY_UNSUPPORTED` | The runtime does not support the feature. |
| `COSSACK_CAPABILITY_ADAPTER_REQUIRED` | The feature needs a separate integration. |
| `COSSACK_CAPABILITY_REQUIREMENTS_UNKNOWN` | The `@Page` options cannot be read. Write `transport` and `stateful` as literal values. |

The environment comes from `CLOUDFLARE_ENV`. You can set these options in `pages.capabilities`:

| Option | Description |
| --- | --- |
| `runtime`, `environment` | The runtime and the Cloudflare environment to check. |
| `bindings` | Names of the bindings, instead of the ones in the Wrangler configuration. |
| `requirements` | Needs of your own features: `[{ feature: 'chat', source: { file: 'vite.config.ts' }, requires: { realtimeCoordination: true } }]` |
