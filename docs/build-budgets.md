# Cloudflare build budgets

A build budget limits the size of your Worker. Set it in `package.json`:

```json
{
  "cossack": {
    "buildBudgets": {
      "uploadKiB": { "warning": 800, "error": 1200 },
      "gzipUploadKiB": { "warning": 250, "error": 400 }
    }
  }
}
```

`cossack build`, `cossack deploy` and `vite build` measure the built Worker with `wrangler deploy --dry-run`. Over the `error` limit, the command fails before any upload. Over the `warning` limit, it reports a warning and continues. Budgets apply only to Cloudflare projects.

The numbers above are examples, not Cloudflare limits. [Cloudflare's own limit](https://developers.cloudflare.com/changelog/post/2026-09-04-increased-worker-size-limit/) uses the uncompressed size.

| Metric | Measures |
| --- | --- |
| `uploadKiB` | Uncompressed upload size, in KiB. |
| `gzipUploadKiB` | Compressed upload size, in KiB. |
| `localStartupProfileMs` | Total time of a local startup profile. |
| `localStartupActiveMs` | The same profile without idle time. |

The startup metrics run your application's startup code on your machine, so they vary and are not Cloudflare's startup time.

A budget also fails with `COSSACK_BUILD_BUDGET_MEASUREMENT_FAILED` if the measurement itself fails or takes more than 30 seconds. `vite build --watch` with a budget fails with `COSSACK_BUILD_BUDGET_WATCH_UNSUPPORTED`. With `--json`, the results are in `data.buildBudgets`.

## Environment and Wrangler file

The budget uses the environment in `CLOUDFLARE_ENV` and the Wrangler file of the project root. For a direct `vite build`, you can set both in `vite.config.ts`:

```ts
import { cossackApp } from 'cossack/vite';

export default cossackApp({
  configPath: 'deployment/worker.jsonc',
  budgets: { environment: 'staging' },
});
```

The CLI does not read `vite.config.ts`. If you use another Wrangler file, also set this variable for the CLI:

```sh
CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH=deployment/worker.jsonc pnpm exec cossack deploy --dry-run
```

## Auxiliary Worker policies

If your build has more Workers (the `auxiliaryWorkers` option of the Cloudflare plugin), give each one a budget by the path of its Wrangler file:

```json
{
  "cossack": {
    "auxiliaryBuildBudgets": [
      {
        "configPath": "workers/jobs/wrangler.jsonc",
        "budgets": { "uploadKiB": { "warning": 200, "error": 300 } }
      }
    ]
  }
}
```

Paths are relative to the project and cannot contain `..`. You can list at most 32 Workers. The selected environment must exist in each file.

`cossack deploy` uploads only the main Worker. Deploy the auxiliary Workers separately.
