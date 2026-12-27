class Entry {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
}
export class DurableObject extends Entry {}
export class WorkerEntrypoint extends Entry {}
export class WorkflowEntrypoint extends Entry {}
export class RpcTarget {}
export const env = {};
export const exports = {};
export const waitUntil = () => {};
export default { DurableObject, WorkerEntrypoint, WorkflowEntrypoint, RpcTarget, env, exports, waitUntil };
