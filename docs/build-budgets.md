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

`cossack build`, `cossack deploy` and `vite build` measure the built Worker with `cf workers check`. Over the `error` limit, the command fails before any upload. Over the `warning` limit, it reports a warning and continues. Budgets apply only to Cloudflare projects.

The numbers above are examples, not Cloudflare limits. [Cloudflare's own limit](https://developers.cloudflare.com/changelog/post/2026-09-04-increased-worker-size-limit/) uses the uncompressed size.

| Metric | Measures |
| --- | --- |
| `uploadKiB` | Uncompressed upload size, in KiB. |
| `gzipUploadKiB` | Compressed upload size, in KiB. |
| `localStartupProfileMs` | Total time of a local startup profile. |
| `localStartupActiveMs` | The same profile without idle time. |

The startup metrics run your application's startup code on your machine, so they vary and are not Cloudflare's startup time.

A budget also fails with `COSSACK_BUILD_BUDGET_MEASUREMENT_FAILED` if the measurement itself fails or takes more than 60 seconds. With `--json`, the results are in `data.buildBudgets`.

## Auxiliary Worker policies

If your build has more Workers (the `auxiliaryWorkers` option of the Cloudflare plugin), give each one a budget by its Worker name:

```json
{
  "cossack": {
    "auxiliaryBuildBudgets": [
      {
        "worker": "my-app-jobs",
        "budgets": { "uploadKiB": { "warning": 200, "error": 300 } }
      }
    ]
  }
}
```

`cossack deploy` uploads only the main Worker. Deploy the auxiliary Workers separately.
