# Cossack Framework application

One component runs on the server and in the browser. Its methods call each other without `fetch()`.
The examples use pnpm.

Look things up in the installed version, offline, before you use an API that you do not know:

```sh
pnpm exec cossack docs search <words>        # the sections that fit best
pnpm exec cossack docs <page>                # one page, for example: forms
pnpm exec cossack docs --package @cossackframework/ui --symbols --symbol Button
pnpm exec cossack explain <code>             # what an error code means
```

After every change, run `pnpm check` and the related tests. `pnpm check` finds type errors,
wrong templates, code that must not reach the browser, and problems with routes and configuration.

- A `@Server()` method runs on the server, and every visitor can call it. Check who calls and what
  they send. `@Client()` keeps a method in the browser. An event handler needs one of the two.
- `server$(() => query(), { initial })` loads the data that `render()` shows. `init()` is only for
  guards, redirects and state that the user edits. A visitor can call a loader without `init()`, so
  check access in the loader or in a middleware.
- An HTTP endpoint is `export const GET = defineApi({ handler })` in a file under `src/pages/api`.
- `@State()` goes to the browser. Keep secrets out of it, and do not trust a value that comes back.
- Render a child component with `${component(Card, { padding: 'sm' }, children)}`. A tag such as `<${Card}>` is an error.
- Use the `--json` form of a command when you read its output with a program.

`.mcp.json` starts the MCP server `cossack`, which offers the same checks and docs as tools.
