// A Workers project exports these classes from `src/index.ts` and names them in `cloudflare.config.ts`.
import { cloudflarePluginRunner, createPluginBridge, PluginTail } from '@cossackframework/cms/cloudflare';
import { networkFor, setPluginRunner } from './index';

// Keeps unconfirmed RomeDB writes when the isolate restarts.
export { RomeDBPendingWrites } from '@cossackframework/romedb/cloudflare';

setPluginRunner(cloudflarePluginRunner());
export const PluginBridge = createPluginBridge<unknown>((env, site) => networkFor(env as never).hostById(site));
export { PluginTail };
