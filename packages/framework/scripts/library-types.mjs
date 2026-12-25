// The Env of the demo imports src/index.ts, and the published declarations must not contain it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const generated = readFileSync(new URL('.cloudflare/types/index.d.ts', root), 'utf8');
const start = generated.indexOf('// Runtime types generated with');
if (start < 0) throw new Error('.cloudflare/types/index.d.ts has no runtime types. Run cf workers types.');
mkdirSync(new URL('.cossack/', root), { recursive: true });
writeFileSync(new URL('.cossack/library-types.d.ts', root), `declare namespace Cloudflare {
  interface Env {
    ASSETS: Fetcher;
    COSSACK_OBJECT: DurableObjectNamespace;
    COSSACK_SSE: DurableObjectNamespace;
  }
}
interface Env extends Cloudflare.Env {}

${generated.slice(start)}`);
