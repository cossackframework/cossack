# Work with the installed Cossack packages

Use the APIs of the installed versions, not online examples of other versions.
Import only the public paths that `docs` lists. Use pnpm.

## Read the docs

```sh
pnpm exec cossack docs --json
pnpm exec cossack docs --package @cossackframework/core --symbols --json
pnpm exec cossack docs --package @cossackframework/ui --symbols --symbol Textarea --json
```

The first command lists the packages, exports, guides and CLI commands. `--symbols`
adds signatures, and `--symbol` returns one export. Component props are in
`propsContract`. If it has `variants`, read the variant you need, because some props
exclude each other. A signature does not mean that an API works on every runtime.

MCP server: `cossack-mcp --project /absolute/path/to/app`. `read_documentation`
accepts `package`, `symbols` and `symbol`. `inspect_project` returns the routes
and configuration.

## Inspect and check

```sh
pnpm exec cossack inspect routes --json
pnpm exec cossack check routes --json
pnpm exec cossack check templates --json
pnpm exec cossack specs
```

- Run `check templates` after you edit `html` or `svg` templates. Errors also fail the Vite build.
- `inspect` and `check` also accept `cloudflare` and `providers`. They read local files only, so they do not show that a deployment works.
- `specs` prints the routes, classes, methods, props, state and UI tree. Its types are in `@cossackframework/core/app-model`.

## Rules

- Keep server logic in server methods, and never trust state or input from the browser.
- Take request data and services from their declared scope.
- Read `--help` before a command that changes files or resources, and use `--dry-run` first.

## CMS sites

Run `pnpm exec cossack cms login --url <address>`, then `pnpm exec cossack cms <command> --json`.
`cossack cms --help` lists the commands, and `cossack cms mcp` prints the MCP configuration of the site.

## Test results

Add the reporter to the Vitest 4 configuration:

```ts
import { defineConfig } from 'vitest/config';
import CossackTestReporter from 'cossack/vitest-reporter';
export default defineConfig({
  test: { reporters: ['default', new CossackTestReporter()] },
});
```

Read the last run with `cossack test-results --json` or `read_test_results`. `ok: true`
means only that the report was read: look at `data.status` and `freshness.status` for
the result. Reports are in `.vitest/cossack`. Ignore `.vitest/` in Git, and do not put
secrets in test names. A report holds at most 10,000 tests and 2 MiB, and the folder 128 runs.

## Development traces

Set `developmentTraces: true` in the options of `cossackPages`, record in the
browser, then run `cossack traces --json` or `read_development_traces`.

## Cloudflare

The Worker and its bindings are in `cloudflare.config.ts`. Use the project's `cf` CLI, not
Wrangler. `--mode <NAME>` selects the values that the file returns for a mode.

`cossack resources plan --json` lists the bindings and what each one needs. `--verify`
looks them up in the account. It changes nothing. `cossack deploy` creates missing D1
databases, KV namespaces, R2 buckets and queues, and `cossack deploy --dry-run` does not
upload or create anything.

Set build limits in `package.json` under `cossack.buildBudgets`. Each metric takes a
`warning` and an `error` limit: `uploadKiB`, `gzipUploadKiB`, `localStartupProfileMs`,
and `localStartupActiveMs`. For auxiliary Workers, use
`cossack.auxiliaryBuildBudgets: [{ worker, budgets }]` with the name of the Worker.
