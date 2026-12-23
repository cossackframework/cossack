---
title: "Local agent tools"
description: "Inspect a Cossack project through a local MCP server."
---

# Local agent tools

`cossack-mcp` is a Model Context Protocol (MCP) server that lets a coding agent inspect your project. It is part of the `cossack` package and works through stdin and stdout. It only reads: it does not build, test, change or deploy the app.

Add it to the configuration of your MCP host:

```json
{
  "command": "node",
  "args": [
    "/absolute/path/to/app/node_modules/cossack/bin/cossack-mcp.js",
    "--project",
    "/absolute/path/to/app"
  ]
}
```

To start it by hand, run `pnpm exec cossack-mcp --project /absolute/path/to/app`.

To manage the content of a running CMS site, use the MCP server of the site instead. See [Management API, CLI and MCP](./cms/api.md).

## Tools

| Tool | Input | Reads |
| --- | --- | --- |
| `inspect_project` | `scope` (required), `environment`, `route`, `locale`, `check` | Facts about routes, bindings, providers, translations, schedules and workflows |
| `read_documentation` | `package`, `symbols`, `symbol` | Exports, types, CLI commands and guides of the installed packages |
| `read_test_results` | `run` | Recorded Vitest runs ([setup](./test-results.md)) |
| `read_development_traces` | `session` | Recorded browser traces ([setup](./development-traces.md#read-captures-from-cli-and-mcp)) |

Every tool returns `{ schemaVersion: 1, versions, ok, data, diagnostics }`. Each diagnostic has a `code`, a `severity` and a `message`. An unknown input field is an error.

A call stops after 30 seconds, and at most four calls run at once. A result over 4 MiB fails with `COSSACK_MCP_RESULT_TOO_LARGE`.

## Inspect the project

```json
{ "scope": "routes", "check": true }
```

| Field | Values |
| --- | --- |
| `scope` | `routes`, `cloudflare`, `providers`, `localization`, `schedules` or `workflows` |
| `environment` | The environment name. Default: `CLOUDFLARE_ENV` |
| `route` | One route. Only for `routes` without `check` |
| `locale` | A language code. Only for `localization`. Default: `en` |
| `check` | With `true`, validation errors set `ok` to `false`. Default: `false` |

The server reads your source files as text and does not run them. To read the Cloudflare configuration, it loads the Wrangler package of the project. Results contain the names of bindings and secrets, but no secret values.

## Read the installed documentation

The CLI returns the same data as `read_documentation`:

```sh
pnpm exec cossack docs --package @cossackframework/core --json
pnpm exec cossack docs --package @cossackframework/core --symbols --json
pnpm exec cossack docs --package @cossackframework/ui --symbols --symbol Textarea --json
```

- The allowed names are `cossack`, `@cossackframework/core`, `@cossackframework/renderer`, `@cossackframework/framework`, `@cossackframework/node-adapter`, `@cossackframework/solar-icons`, `@cossackframework/database`, `@cossackframework/auth`, `@cossackframework/scaffold`, `@cossackframework/ui`, `@cossackframework/studio`, `@cossackframework/typescript-plugin`, `@cossackframework/romedb`, `@cossackframework/cms`, `@cossackframework/dashboard`.
- Without `package`, the result covers all Cossack packages.
- `symbols` adds the exported types with their signatures. It needs a `package`.
- `symbol` returns one export only. Use it when the full result is too large. An unknown name gives `COSSACK_DOCS_SYMBOL_NOT_FOUND`.

For a UI component, `propsContract` lists its props. If its status is `partial`, the props depend on each other, so read `variants` before you combine them.

## Add guides to a package

A package can publish guides for agents in a file `agent-docs.json` (at most 256 KiB):

- The file has `schemaVersion: 1` and a `guides` array.
- Each guide has `id`, `title`, `summary`, `imports`, `markdown` and `examples`.
- Each example has `id`, `language: "typescript"` and `source`.

A guide is left out if one of its `imports` is not exported by the package.
