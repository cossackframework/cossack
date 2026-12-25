---
title: "Tracing"
description: "See how long each request takes with OpenTelemetry."
---

# Tracing

## Cloudflare Workers

Cloudflare records requests, `fetch()` calls and database queries without code. Turn it on in `worker` of `cloudflare.config.ts`:

```ts
observability: { traces: { enabled: true } },
```

To send the traces to another service, see [OpenTelemetry export](https://developers.cloudflare.com/observability/export/opentelemetry/).

## Node.js

Install OpenTelemetry and its Hono middleware:

```bash
pnpm add @hono/otel @opentelemetry/sdk-node @opentelemetry/exporter-trace-otlp-http
```

Start it before the server, in `scripts/tracing.js`:

```js
import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';

new NodeSDK({ serviceName: 'my-app', traceExporter: new OTLPTraceExporter() }).start();
```

Add the middleware first in `src/bootstrap/middlewares.ts`:

```ts
import type { MiddlewareHandler } from 'hono';
import { httpInstrumentationMiddleware } from '@hono/otel';

const middlewares: MiddlewareHandler[] = [
  httpInstrumentationMiddleware(),
];

export default middlewares;
```

Then build, and start the server with the script:

```bash
node --import ./scripts/tracing.js dist/server/index.js
```

Set `OTEL_EXPORTER_OTLP_ENDPOINT` to the address of your collector.

To connect a trace with a [failure log](./server-logging.md), add the header `X-Cossack-Request-Id` to the span: `httpInstrumentationMiddleware({ captureResponseHeaders: ['x-cossack-request-id'] })`.
