# Built-in API CORS

`packages/framework/src/middlewares/cors.ts`. The options are in [configuration](../docs/config.md#cors).

- CORS runs after the config scope exists and before project middleware. A valid preflight ends with `204` without auth or database work, and error responses still carry CORS headers.
- It covers `/api`, `/api/*` and the configured `paths` (each path and everything below it). Pages and the transports (`/crpc`, `/upload`, `/sse`, `/ws`) are never covered.
- Without `src/config/cors.ts` it is enabled with no allowed origins.
- `origins` accepts exact origins, `*`, `https://*.example.com` and `*.example.com`. A subdomain pattern does not match the apex. An invalid entry matches nothing. `*` with credentials is a configuration error.
- CORS only controls what browsers can read. It is not access control.
