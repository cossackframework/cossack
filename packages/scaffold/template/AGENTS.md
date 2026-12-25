# Cossack Framework application

The examples use pnpm. Before you use an unfamiliar API, read the docs of the installed version:

```sh
pnpm exec cossack docs --json
pnpm exec cossack docs --package @cossackframework/core --symbols --json
pnpm exec cossack inspect routes --json
```

After you change code:

- Run `pnpm typecheck` and the related tests.
- Run `pnpm exec cossack check routes --json`.
- After you edit `html` templates, run `pnpm exec cossack check templates --json`.

Write child components as tags: `<${Card} padding="sm">...</${Card}>`. Keep server
logic in server methods, and never trust state or input from the browser.

The MCP server is `cossack-mcp --project /absolute/path/to/app`.
