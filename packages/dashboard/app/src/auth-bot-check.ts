import { createTurnstileVerifier } from '@cossackframework/auth/turnstile';
import { getClientIp, getRequestContext } from '@cossackframework/core';

export type BotCheckAction = 'login' | 'register' | 'reset';

export function botCheckKey(): string | null {
  const siteKey = env('TURNSTILE_SITE_KEY', '');
  return siteKey && env('TURNSTILE_SECRET_KEY', '') ? siteKey : null;
}

export async function passesBotCheck(token: unknown, action: BotCheckAction): Promise<boolean> {
  if (!botCheckKey()) return true;
  const c = getRequestContext();
  const verifier = createTurnstileVerifier({
    secret: env('TURNSTILE_SECRET_KEY', ''),
    expectedHostname: env('TURNSTILE_HOSTNAME', '') || (c ? new URL(c.req.url).hostname : ''),
    expectedAction: action,
  });
  const ip = c ? getClientIp(c) : '';
  const verdict = await verifier.verify({ token, ...(ip && /^[a-fA-F0-9:.]{1,64}$/.test(ip) ? { remoteIP: ip } : {}) });
  return verdict.success;
}
