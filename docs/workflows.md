# Workflows

A workflow is a process that can wait, sleep, and continue across requests. Cloudflare [Workflows](https://developers.cloudflare.com/workflows/) saves the result of each step, so a restart does not repeat finished steps.

Run `cossack add workflows` to create the files below and the binding.

## Define a workflow

`src/workflows/approval.ts`:

```ts
import { input } from '@cossackframework/core/input';
import { defineWorkflow, type WorkflowContext } from '@cossackframework/core/workflows';
import { prepareRecord, finishRecord } from './operations';

const events = { approved: input.object({ approved: input.boolean() }) };
export const approvalWorkflow = defineWorkflow({
  name: 'approval', version: 1,
  schema: input.object({ reference: input.string() }), events,
  async run(payload, { identity, env, step }: WorkflowContext<typeof events, Env>) {
    await step.do('prepare', async () => {
      await prepareRecord(env, payload.reference, identity.id);
      return { reference: payload.reference };
    }, { retries: { limit: 3, delay: 1000, backoff: 'exponential' } });
    const decision = await step.waitForEvent('approval', 'approved', { timeout: 86400000 });
    await step.do('finish', async () => {
      await finishRecord(env, payload.reference, decision.approved, identity.id);
      return null;
    });
    return { approved: decision.approved };
  },
});
```

`./operations` is your own module.

| Step | Behavior |
| --- | --- |
| `step.do(name, callback, { retries, timeout })` | Runs the callback and saves its result. |
| `step.sleep(name, milliseconds)` | Waits. |
| `step.waitForEvent(name, type, { timeout })` | Waits for an event that you declared in `events`. |

- A step can run again after its side effect already happened. Use an idempotency key, such as `identity.id` with the step name, for payments, emails, and writes.
- Do not cause side effects outside of steps.
- Inputs, events, and results must be plain JSON data. Use ISO strings for dates.
- Do not change step names or their order while instances run. Increase `version` for a new process.

## Connect it to Cloudflare

`src/workflows/entry.ts`:

```ts
import { createCloudflareWorkflow } from '@cossackframework/framework/workflows';
import { approvalWorkflow } from './approval';
export class ApprovalWorkflow extends createCloudflareWorkflow(approvalWorkflow) {}
```

Export it from `src/index.ts` with `export { ApprovalWorkflow } from './workflows/entry';`. Do not import this file anywhere else, because it only loads on Cloudflare. Then add the workflow to `cloudflare.config.ts`:

```ts
env: {
  WORKFLOWS: bindings.workflow({ name: 'my-app-approval', worker: 'my-app', exportName: 'ApprovalWorkflow' }),
},
exports: {
  ApprovalWorkflow: exports.workflow({ name: 'my-app-approval' }),
},
```

`src/workflows.json` lists each workflow as `{ name, version, binding, className }`. The build compares it with `cloudflare.config.ts` and fails with `COSSACK_WORKFLOW_BINDINGS_MISMATCH` if they differ, or with `COSSACK_WORKFLOW_PROVIDER_REQUIRED` on another runtime. `cossack inspect workflows [--mode <name>]` and `cossack check workflows` run the same test.

## Start and control it

`src/workflows/index.ts`:

```ts
import { createWorkflowClient } from '@cossackframework/core/workflows';
import { createCloudflareWorkflowProvider } from '@cossackframework/framework/workflows/provider';
import { approvalWorkflow } from './approval';
import { authorizeRecordWorkflow } from '../auth/authorize-workflow';

export function createApproval(env: Env) {
  return createWorkflowClient(approvalWorkflow, createCloudflareWorkflowProvider(env.WORKFLOWS), {
    namespace: 'approval-v1',
    authorize: async (operation, identity) => authorizeRecordWorkflow(operation, identity),
  });
}
```

`authorize` is your access rule. The generated file does not have one, so add it, or check access before every call. Holding an identity does not prove that the caller owns it: compare `identity.scope` with the signed-in user.

In a server handler (import `workflows/index`, because `workflows.json` has the same base name):

```ts
import { createApproval } from '../workflows/index';
const client = createApproval(env);
const identity = await client.invoke({ reference: '123' }, {
  key: 'approval-123', scope: { tenantId: trustedTenantId, actorId: trustedUserId },
});
await client.sendEvent(identity, 'approved', { approved: true });
const status = await client.inspect(identity);
```

`pause`, `resume`, and `terminate` also take the identity. Terminating does not undo finished steps.

`inspect` returns a `status`: `queued`, `running`, `paused`, `waiting`, `complete`, `failed`, `terminated`, or `unknown`. It does not return inputs, results, or error messages. In local development, a workflow that waits for an event can show `running`.

| `WorkflowError` code | Cause |
| --- | --- |
| `WORKFLOW_DUPLICATE` | A workflow with this key and scope exists. |
| `WORKFLOW_INPUT_INVALID`, `WORKFLOW_EVENT_INVALID` | The input or event does not match its schema. |
| `WORKFLOW_IDENTITY_INVALID` | The identity was changed or belongs to another definition. |
| `WORKFLOW_PROVIDER_UNAVAILABLE` | Cloudflare did not answer. |
| `WORKFLOW_TERMINATED` | The workflow was terminated. |

## Unit tests

`createLocalWorkflowProvider(definition, { env, sleep })` from `@cossackframework/core/workflows` runs workflows in memory. Pass your own `sleep(milliseconds, signal)` to skip waiting. It loses everything on restart, so do not use it in production.
