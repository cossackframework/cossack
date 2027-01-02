import type { EnvFunction } from '@cossackframework/framework/config';

/** On Node, `ROMEDB_URL` defaults to a local file that needs no token. Workers reach RomeDB over HTTP. */
export const requirements = { variables: {
  ROMEDB_URL: { type: 'string', required: true, secret: true, runtimes: ['cloudflare'] },
  ROMEDB_TOKEN: { type: 'string', required: true, secret: true, runtimes: ['cloudflare'] },
  ROMEDB_SITES_URL: { type: 'string', required: false },
  ROMEDB_SITES_TOKEN: { type: 'string', required: false, secret: true },
}, bindings: {
  ROMEDB_PENDING: { kind: 'object', required: true, runtimes: ['cloudflare'] },
} } as const;

export default ({ env }: { env: EnvFunction }) => ({ url: env('ROMEDB_URL', '') });
