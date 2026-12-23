# Schedules and Cron

A schedule dispatches a registered [background job](./jobs.md) at a cron time. The job's validation, idempotency, retries, and cleanup apply as usual.

```ts
import { createScheduleRuntime } from '@cossackframework/core/schedules';

const schedules = createScheduleRuntime({
  dispatcher: jobs, // your job runtime
  schedules: [{
    name: 'daily-report', cron: '0 9 * * MON-FRI', job: 'report',
    payload: { title: 'Daily report' }, scope: { tenantId: 'tenant-1' },
  }],
});

console.log(schedules.list());
await schedules.runOnce('daily-report', { scheduledTime: Date.UTC(2026, 9, 5, 9) });
```

| Function | Behavior |
| --- | --- |
| `list()` | Returns names, cron expressions, job names, and policies. It leaves out payloads and scopes. |
| `runOnce(name, { scheduledTime })` | Dispatches one schedule for the given time. It does not compare the time with the cron expression. |
| `scheduled({ cron, scheduledTime })` | Dispatches every schedule with that cron expression. An unknown expression fails. |
| `validateScheduleDefinitions(json)` | Checks definitions that come from JSON. Pass its result to `createScheduleRuntime`. |
| `validateScheduleCron(expression)` | Checks and normalizes one cron expression. |

Every definition needs a unique `name`, a JSON `payload`, and a `scope` (`{}`, `tenantId`, `actorId`, or both).

## Time and expression syntax

Times are UTC. `scheduledTime` is in milliseconds since the Unix epoch.

An expression has five fields: minute (0–59), hour (0–23), day of month (1–31), month (1–12 or JAN–DEC), and weekday (1–7 or SUN–SAT). Weekday 1 is Sunday, as in [Cloudflare cron triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/). Fields accept `*`, lists, ascending ranges, and steps such as `*/15` or `MON-FRI/2`. Seconds, macros, `?`, `L`, `W`, and `#` are not supported.

## Delivery, overlap, and retries

- Each occurrence uses `schedule:<name>:<timestamp>` as its job idempotency key, so a repeated event does not run the job twice while the job ledger keeps the key.
- Two occurrences of one schedule can run at the same time. If they must not overlap, use a durable lock in the job handler.
- After dispatch, the job runtime retries failed handlers. A failed dispatch rejects the event and is not retried.
- Missed occurrences are not replayed. Call `runOnce` with the original timestamp to replay one.
- Node has no built-in timer. Call `runOnce` or `scheduled` from an external scheduler.

## Generated Cloudflare applications

`cossack add schedules` also adds the `jobs` feature. It creates:

- `src/schedules.json` with one example schedule, `hourly-record`
- `src/schedules/index.ts` with `createSchedules(env)`
- a `"triggers": { "crons": ["0 * * * *"] }` entry in `wrangler.jsonc`
- a `scheduled(controller, env)` handler in `src/index.ts`

The build makes sure that `triggers.crons` of the selected Wrangler environment (`CLOUDFLARE_ENV`) lists exactly the cron expressions in `src/schedules.json`. Otherwise it fails with `COSSACK_SCHEDULE_TRIGGERS_MISMATCH`. On a runtime other than Cloudflare it fails with `COSSACK_SCHEDULER_ADAPTER_REQUIRED`. `cossack inspect schedules [--env <name>]` and `cossack check schedules` run the same test.
