---
title: "Local agent tools"
description: "Let a coding agent check a project, read its docs and call the running app."
---

# Local agent tools

`cossack-mcp` is a Model Context Protocol (MCP) server for coding agents. It checks your project, reads the documentation of the installed version, and calls the running development server. It is part of the `cossack` package and works through stdin and stdout.

A new project has it in `.mcp.json`. In an older project, add it there or in the configuration of your agent:

```json
{
  "mcpServers": {
    "cossack": {
      "command": "node",
      "args": ["node_modules/cossack/bin/cossack-mcp.js", "--project", "."]
    }
  }
}
```

To manage the content of a running CMS site, use the MCP server of the site instead. See [Management API, CLI and MCP](./cms/api.md). To offer functions of your own application, see [Assistants and MCP](./ai.md).

## Tools

| Tool | Input | Result |
| --- | --- | --- |
| `check_project` | `mode` | Every problem that [`cossack check`](./cossack-cli.md#cossack-check) finds. It also writes the generated types. |
| `explain_code` | `code` | What an error code means, and how to fix it |
| `read_documentation` | `search`, `page` or `package`; with `package` also `symbols`, `symbol` | The documentation of the installed version, as in [`cossack docs`](./cossack-cli.md#cossack-docs) |
| `call_app` | `path`, `method`, `args`, `visitor` | A page of the running development server, or the result of a server method, as in [`cossack call`](./cossack-cli.md#cossack-call-path-method-arguments) |
| `read_app_log` | `errors`, `limit` | The last output of the development server |
| `read_database_schema` | `table` | Tables, columns, types and indexes of the database, without rows |
| `inspect_project` | `scope`, `mode`, `route`, `locale`, `check` | Facts about routes, bindings, providers, translations, schedules and workflows |
| `read_test_results` | `run` | Recorded Vitest runs ([setup](./test-results.md)) |
| `read_development_traces` | `session` | Recorded browser traces ([setup](./development-traces.md#read-captures-from-cli-and-mcp)) |

Every tool returns `{ schemaVersion: 1, versions, ok, data, diagnostics }`. Each diagnostic has a `code`, a `severity` and a `message`. An unknown input field is an error.

`call_app` can change data, because it calls your server methods. The other tools only read. No tool builds, tests or deploys the app.

A call stops after 30 seconds, and at most four calls run at once. A result over 4 MiB fails with `COSSACK_MCP_RESULT_TOO_LARGE`.

## Inspect the project

```json
{ "scope": "routes", "check": true }
```

| Field | Values |
| --- | --- |
| `scope` | `routes`, `cloudflare`, `providers`, `localization`, `schedules` or `workflows` |
| `mode` | The Vite mode. Default: `production` |
| `route` | One route. Only for `routes` without `check` |
| `locale` | A language code. Only for `localization`. Default: `en` |
| `check` | With `true`, validation errors set `ok` to `false`. Default: `false` |

The server reads your source files as text and does not run them. The exception is `cloudflare.config.ts`, which it runs to read the bindings. Results contain the names of bindings and secrets, but no secret values.

## Add guides to a package

A package can publish guides for agents in a file `agent-docs.json` (at most 256 KiB):

- The file has `schemaVersion: 1` and a `guides` array.
- Each guide has `id`, `title`, `summary`, `imports`, `markdown` and `examples`.
- Each example has `id`, `language: "typescript"` and `source`.

A guide is left out if one of its `imports` is not exported by the package.
