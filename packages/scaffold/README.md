# @cossackframework/scaffold

The recipe engine of the `cossack` CLI, for Node.js. It creates a project, adds
and removes features, and switches the runtime.

```js
import {
  createApp,
  addFeature,
  removeFeatureFromProject,
  switchAdapter,
} from '@cossackframework/scaffold';

const project = await createApp('my-app', {
  adapter: 'cloudflare',
  preset: 'minimal',
  interactive: false,
});

await addFeature(project.projectDir, 'dashboard', {
  features: ['users', 'sessions'],
  interactive: false,
});

await removeFeatureFromProject(project.projectDir, 'database', {
  interactive: false,
});

await switchAdapter(project.projectDir, 'node', {
  database: 'sqlite',
  interactive: false,
});
```

The recipe of a project is in `package.json#cossack`: its features, the template
version and the options that differ from the defaults. A project without it cannot
be changed by these functions. They keep files that you edited and report conflicts.

`switchAdapter()` can change the database configuration, but it never migrates
the data. It keeps the environment file of the previous runtime.

`recipeCapabilityRequirements(recipe)` returns what the selected features need
from the runtime, and `recipeCapabilityDiagnostics(recipe)` reports what the
runtime does not support.

The versions of third-party packages in new projects are in `package.json` under
`scaffold.dependencyVersions`.

## Recipes

| Feature | What it adds | Before you use it |
| --- | --- | --- |
| `resource` | `/resource`: a read-only list with `server$`, refresh and retry | Replace the sample loader. Authorize private data inside it. |
| `mutation` | `/mutation`: a form with client rules and a server input schema | It saves nothing. Add authorization and your own write. |
| `scoped-service` | `/scoped-service`: a layout and two pages that share one service | The browser holds the state, so do not trust it on the server. |
| `protected-route` | `/protected-route`: a layout that requires a session | Run `cossack migration up`. In an existing app, set `AUTH_REDIRECT_AFTER_LOGIN`. |
| `jobs` | A Cloudflare Queue producer and consumer with a D1 ledger | Apply the `JOB_STATE` migration. Read the [jobs guide](../../docs/jobs.md). |
| `turnstile` | A contact page with a Turnstile widget and server verification | Set `TURNSTILE_SITE_KEY`, `TURNSTILE_HOSTNAME` and the secret `TURNSTILE_SECRET_KEY`. Read the [server guide](../auth/docs/turnstile.md). |
| `ai` | `/assistant`: a chat with Claude, and an MCP server at `/api/mcp`, with the same tools | Set the secret `ANTHROPIC_API_KEY`. Read the [guide](../../docs/ai.md). |
| `schedules` | `src/schedules.json` and a Cron handler that dispatches jobs | Keep the JSON file and the Cron triggers the same. Read the [schedules guide](../../docs/schedules.md). |
| `notifications` | Email templates, a delivery ledger and user preferences | Apply both migrations and set `MAIL_FROM`. Preferences start disabled. Read the [notifications guide](../../docs/notifications.md). |

## Test the CLI from the workspace

This command packs every workspace package, creates a Node.js app from the
tarballs, runs its migrations and builds it. Set `COSSACK_KEEP_SMOKE=1` to keep
the app:

```sh
pnpm run test:scaffold:local
```
