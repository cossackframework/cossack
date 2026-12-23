---
title: "Stored test results"
description: "Record Vitest runs and read them through the CLI or MCP."
---

# Stored test results

The Cossack reporter records Vitest 4 runs, so that a tool or agent can read the results later. Add it to your Vitest configuration:

```ts
import { defineConfig } from 'vitest/config';
import CossackTestReporter from 'cossack/vitest-reporter';

export default defineConfig({
  test: {
    reporters: ['default', new CossackTestReporter()],
  },
});
```

Each run writes a record to `.vitest/cossack`. Add `.vitest/` to `.gitignore`. Use the project directory with `package.json` as Vitest's `root`.

```sh
pnpm exec cossack test-results --json                    # the latest run
pnpm exec cossack test-results --run <run-uuid> --json
```

In MCP, use `read_test_results` with `{}` or `{ "run": "<run-uuid>" }`. Reading never runs tests.

## Read the result

The exit code and `ok` only say whether the record was read. A failed test run also returns `ok: true`, so read these fields:

| Field | Meaning |
| --- | --- |
| `data.status: missing` | No record exists. |
| `data.report.state` | `running`, `passed`, `failed`, or `interrupted`. |
| `data.report.scope: selected-tests` | The record covers only the tests that ran, which can be a filtered selection. |

`data.freshness.status` compares the project files with the files at the time of the run:

| Status | Meaning |
| --- | --- |
| `matches` | The files are the same. |
| `changed` | Files changed after the run. |
| `changed-during-run` | Files changed during the run. |
| `unknown` | The files could not be compared, for example because the project is too large. |
| `unfinished` | The run did not finish. |

The comparison does not include dependencies, `.env`, or external services.

## Privacy and limits

Records contain test names, files, states, and error counts, but no error messages or output. Known secret values are removed from names, but do not put sensitive data in test names.

A record can have at most 2 MiB and 10,000 tests, and at most 128 records are kept. Old records are not removed automatically. If the limit is reached, delete some from `.vitest/cossack`.
