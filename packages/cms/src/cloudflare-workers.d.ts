declare module 'cloudflare:workers' {
    export abstract class WorkerEntrypoint<Env = unknown, Props = unknown> {
        protected ctx: { readonly props: Props; waitUntil(promise: Promise<unknown>): void; readonly exports: Record<string, unknown> };
        protected env: Env;
        constructor(ctx: unknown, env: Env);
    }
    export const env: unknown;
    export const exports: unknown;
}
