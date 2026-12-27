declare module "cloudflare:workers" {
  export abstract class DurableObject<Env = unknown> {
    protected ctx: {
      readonly storage: {
        readonly sql: { exec(query: string, ...bindings: unknown[]): Iterable<Record<string, unknown>> };
        transactionSync<T>(callback: () => T): T;
        deleteAll(): Promise<void>;
      };
      blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
    };
    protected env: Env;
    constructor(ctx: unknown, env: Env);
  }
}
