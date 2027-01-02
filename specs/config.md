# Configuration System

Code: `packages/framework/src/config.ts`, `config-*.ts`, and `cossackConfig()` in `vite-plugin.ts`. User guide: [configuration](../docs/config.md).

## Decisions

- Factories, not objects. Each `src/config/*.ts` default-exports a synchronous function. Worker bindings do not exist when a module loads, so config is evaluated for each request.
- One AsyncLocalStorage (ALS) scope per request. Many requests share an isolate. The scope wraps the rest of the request, so all later middleware, handlers and components read the values of their own request. Without a scope, `config()` returns its default, and `env()` and `binding()` throw unless the call gives one.
- One function for each kind of value: `config()` for application code, `env()` for config files, `binding()` for bindings. They are globals of the server, and the docs never show an import. Packages import them from `framework/config`.
- A missing value is an error that names it, and never prints a value. A call says that the value is optional: `env(name, '')`, `binding(name, null)`. Components and services have no `env` property.
- Framework owns it, not core.
- Server only, by two layers. `virtual:cossack-config` is `{}` in the client, and the security plugin replaces a direct import of `src/config/*.ts` (a plugin's too) with an empty default export.

## Evaluation

`prepareConfigStore(factories, bindings, { requirements, context })`:

1. Checks every active requirement. The first failure throws `ConfigRequirementError` before any factory runs.
2. Runs the factories in a fresh scope that holds the bindings and an empty config tree. `config()` inside a factory therefore sees nothing, and an outer request's bindings are not inherited.
3. Returns the store. The caller enters it with `runWithConfig`.

The callers are the config middleware in `createApp()`, SSG, and the revalidation of open SSE and WebSocket connections, which keeps the original runtime and environment. `buildConfig` is the low-level evaluator and sets up no scope.

SSG uses runtime `ssg` and supplies only `APP_URL`. A required live binding fails before locale setup or page code runs.

The flash middleware reads `c.env.APP_SECRET` directly, so it works without `src/config/app.ts`.

## Requirements

A config file can export a literal `requirements` object. The syntax is in the [guide](../docs/config.md#required-values).

- Variables are required by default. `coerce` and `secret` default to false. Number coercion takes finite decimal or exponent strings. Boolean coercion takes booleans, `1`, `0`, `true` and `false`.
- Two declarations of one name must agree on type, coercion and binding kind. `required` and `secret` win if any declaration sets them.
- Binding kinds check the shape of the object only. Every kind except `object` needs Cloudflare. No binding method is called.
- `secret` is a label. It does not stop code from publishing the value.

Three modules share the rules: `config-requirements.ts` (no Node APIs, used at runtime), `config-inspection.ts` (static reading of literal exports. Anything dynamic is reported as unknown), and `config-preflight.ts` (Node-only, reads `cloudflare.config.ts` for the selected mode, for Vite, the CLI and deploy). The raw values that preflight reads must never be serialized. Its results hold names and diagnostics only.

A build and `cossack deploy` fail before they write output. Development startup allows incomplete values. Node has no binding catalog, so its values are checked only when a request is prepared.

## Types

`cossackConfig()` and `cossack config --generate` write `.cossack/config.d.ts` through `config-codegen.ts`. It refers to each factory with type-only imports, and never runs one. An explicit `CossackConfigRegistry` entry replaces the generated type of the same key. Once either registry has an entry, `config()` accepts only known paths. A hand-written `.cossack/config.d.ts` stops generation with `COSSACK_CONFIG_GENERATION_CONFLICT`.
