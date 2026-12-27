import { recoverAccount as recoverByCode } from '#app/auth';
import type { Context } from 'hono';
import { getClientIp } from '@cossackframework/core';
import { type CmsHost } from '@cossackframework/cms/server';
import { sha256Hex, timingSafeEqual } from '@cossackframework/cms/server/internal';
import type { CmsBindings } from './index';
import { siteOrigin } from './seo';

export const RECOVERY_ATTEMPTS = Object.freeze({ max: 5, windowMs: 15 * 60_000 });
export const RECOVERY_CODE_MIN_LENGTH = 16;

export class RecoveryError extends Error {
    constructor(readonly code: 'CMS_RECOVERY_OFF' | 'CMS_RECOVERY_WEAK' | 'CMS_UNAUTHENTICATED' | 'CMS_RATE_LIMITED' | 'CMS_NOT_FOUND' | 'CMS_VALIDATION' | 'CMS_UNAVAILABLE', message: string, readonly status: 400 | 401 | 403 | 404 | 429 | 503) {
        super(message);
    }
}

export function recoveryCode(env: unknown): string | null {
    const code = (env as { CMS_RECOVERY_CODE?: unknown } | undefined)?.CMS_RECOVERY_CODE;
    return typeof code === 'string' && code.trim() ? code.trim() : null;
}

export interface RecoveryResult {
    readonly email: string;
    readonly resetUrl: string;
    readonly expiresAt: number;
    readonly secondFactorsCleared: boolean;
}

export async function recoverAccount(c: Context, input: { code: unknown; email: unknown; secondFactors?: unknown }): Promise<RecoveryResult> {
    const expected = recoveryCode(c.env);
    if (!expected) throw new RecoveryError('CMS_RECOVERY_OFF', 'Recovery mode is off: set CMS_RECOVERY_CODE in the environment to turn it on.', 403);
    if (expected.length < RECOVERY_CODE_MIN_LENGTH) throw new RecoveryError('CMS_RECOVERY_WEAK', `CMS_RECOVERY_CODE must be at least ${RECOVERY_CODE_MIN_LENGTH} characters.`, 403);
    const host: CmsHost = c.get('cms');
    const address = getClientIp(c) || 'unknown';
    if (!(await host.attempts.attempt('recovery', `a:${address}`, RECOVERY_ATTEMPTS.max, RECOVERY_ATTEMPTS.windowMs)))
        throw new RecoveryError('CMS_RATE_LIMITED', 'Too many recovery attempts. Wait fifteen minutes.', 429);
    // Digests have equal length, so the comparison time does not show the length of the code.
    if (typeof input.code !== 'string' || !timingSafeEqual(await sha256Hex(input.code), await sha256Hex(expected))) throw new RecoveryError('CMS_UNAUTHENTICATED', 'The recovery code is not correct.', 401);
    const email = typeof input.email === 'string' ? input.email.trim() : '';
    if (!email || email.length > 254 || !email.includes('@')) throw new RecoveryError('CMS_VALIDATION', 'Give the email address of the account.', 400);

    const secondFactorsCleared = input.secondFactors === true;
    // Log first, and stop when the log write fails.
    const member = await host.users.findByEmail(email).catch(() => null);
    try { await host.audit.record({ actor: 'system:recovery', action: secondFactorsCleared ? 'recover-account-factors' : 'recover-account', resource: 'cms/users', recordId: member?.id ?? email }); }
    catch (error) {
        console.error('[cms] could not log a recovery', error);
        throw new RecoveryError('CMS_UNAVAILABLE', 'The recovery could not be recorded in Tools → Activity, so it was not made. Try again.', 503);
    }

    const result = await recoverByCode(input.code, email, secondFactorsCleared);
    if ('error' in result) {
        throw new RecoveryError(result.status === 404 ? 'CMS_NOT_FOUND' : result.status === 429 ? 'CMS_RATE_LIMITED' : result.status === 401 ? 'CMS_UNAUTHENTICATED' : result.status === 403 ? 'CMS_RECOVERY_OFF' : 'CMS_VALIDATION',
            result.status === 404 ? `No active account with the email ${email} on this site.` : result.error, result.status);
    }
    return result;
}
