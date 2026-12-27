# Isolated Plugins

On Cloudflare, a plugin with server code only runs in its own Dynamic Worker, with no bindings and no network. User guide: [where server code runs](../docs/cms/plugins.md#where-server-code-runs).

| Part | Code |
| --- | --- |
| Which plugins are isolated, the bundle | `packages/framework/src/plugin-isolation.ts` |
| Host side: runner, limits, bridge calls | `packages/cms/src/server/isolation.ts` |
| Cloudflare runner, `PluginBridge`, `PluginTail` | `packages/cms/src/cloudflare.ts` |
| Plugin side | `packages/cms/src/isolate.ts`, `isolate-core.ts` |
| What crosses the bridge (`ISOLATE_MEMBERS`) | `packages/cms/src/isolation.ts` |

## Decisions

- The files decide, not a flag. Only `server.ts` with data beside it can be isolated. UI code runs in the browser on the site's origin, where a script can act as the signed-in user, so splitting one plugin protects nothing.
- UI of an isolated plugin is data. A block with `"server": true` is drawn by `context.blocks.add()`, which returns core blocks. The host checks them (`packages/cms/src/server/drawn-blocks.ts`), refuses `core/html`, and puts them in place of the block before it loads media, where patterns are expanded too.
- Node does not isolate, because it has no Worker Loader. The plugin runs in the application, and its status says so.
- No fallback. Without the `LOADER` binding a Cloudflare build fails, and at run time the plugin stays inactive.
- One bundle per plugin version is part of the deploy, as text in the registry. Node built-ins and `cloudflare:` imports fail the build.
- One Worker per version, shared by all sites, with the ID `<name>@<version>:<hash>`. Code and environment are fixed per ID, so nothing of a site goes in them. Dynamic Workers are billed by count.
- Handlers come from the manifest. The host registers one stand-in per declared hook, command and job, because it cannot ask an isolate what `register()` added. A hook's manifest `priority` places the plugin among others. Its own priorities order handlers inside the isolate.
- The bridge travels with each call. `PluginBridge` is made with `ctx.exports` and carries the site, the plugin, the deadline and the allowed principals as props, which plugin code cannot see or change. It serves only `ISOLATE_MEMBERS` and never `unrestricted`. The host checks every grant again.
- The plugin acts only as a principal that came with the call, or as itself.
- The context looks the same. The runtime finds the current call's bridge through `AsyncLocalStorage`, so handlers that captured `context` work. `register()` runs once per site and isolate.
- Data crosses as structured clones. Data that cannot be cloned fails the handler with `COSSACK_PLUGIN_PAYLOAD`. Errors keep their `code`.

## Limits

| | CPU | Subrequests |
| --- | --- | --- |
| Hooks | 50 ms | 50 |
| Commands, jobs, schedules | 1,000 ms | 1,000 |

At most four isolated plugins run at once per request, which is the platform's limit. Miniflare enforces neither, so tests see only the host's own deadlines. The numbers are first guesses and are not measured on Cloudflare.
