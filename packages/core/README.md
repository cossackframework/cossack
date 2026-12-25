# Cossack Core

The components, decorators, state and services of Cossack. Create a project with
the [Cossack CLI](https://cossack.dev/docs/cossack-cli).

Cloudflare runtime types, such as `DurableObjectNamespace` and `WebSocketPair`,
are global types in [`worker-configuration.d.ts`](./worker-configuration.d.ts).
Do not import them. An application generates its own binding types with
`cf workers types`.
