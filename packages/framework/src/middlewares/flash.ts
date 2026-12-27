import type { MiddlewareHandler } from 'hono';
import { isTransportPath } from '../transport-routes.js';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { signValue, verifyValue } from '@cossackframework/core';
import { assertResponseHeadersMutable, keptFlash, type FlashStore } from '@cossackframework/core/internal';
import { ensureFlashAlsWired, runWithFlash } from '../flash-context.js';

const COOKIE_NAME = 'cossack_flash';
// Seconds. Long enough for one redirect.
const DEFAULT_MAX_AGE = 30;

interface SignedFlashPayload {
    format: 'cossack-flash';
    expiresAt: number;
    data: Record<string, unknown>;
}

function isSignedFlashPayload(value: unknown): value is SignedFlashPayload {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const payload = value as Record<string, unknown>;
    return payload.format === 'cossack-flash' &&
        Number.isSafeInteger(payload.expiresAt) && (payload.expiresAt as number) > Date.now() &&
        !!payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data);
}

export interface FlashMiddlewareOptions {
    secretEnvName?: string;
    /** Seconds. Defaults to 30. */
    maxAge?: number;
}

export function resolveSecret(c: any, envName: string): string | undefined {
    return c.env?.[envName] ?? c.env?.COSSACK_SECRET ?? c.env?.SECRET;
}

export function createFlashMiddleware(
    options: FlashMiddlewareOptions = {},
): MiddlewareHandler {
    const secretEnvName = options.secretEnvName ?? 'APP_SECRET';
    const maxAge = options.maxAge ?? DEFAULT_MAX_AGE;
    if (!Number.isSafeInteger(maxAge) || maxAge <= 0) {
        throw new RangeError('[Cossack] Flash maxAge must be a positive whole number of seconds.');
    }

    return async (c, next) => {
        ensureFlashAlsWired();
        const transport = isTransportPath(c.req.path);

        let incoming: Record<string, unknown> = {};
        const token = getCookie(c, COOKIE_NAME);
        if (token) {
            const secret = resolveSecret(c, secretEnvName);
            if (secret) {
                const payload = await verifyValue<unknown>(token, secret);
                if (isSignedFlashPayload(payload)) incoming = payload.data;
            }
            if (!transport || !Object.keys(incoming).length) deleteCookie(c, COOKIE_NAME, { path: '/' });
        }

        const store: FlashStore = { outgoing: {}, incoming,
            assertWritable: () => assertResponseHeadersMutable(c, 'write flash data') };
        await runWithFlash(store, () => next());

        if (transport && c.res.status >= 400) return;
        if (!transport || Object.keys(store.outgoing).length > 0) {
            Object.assign(store.outgoing, keptFlash(store));
        }
        const outgoingKeys = Object.keys(store.outgoing);
        if (outgoingKeys.length > 0) {
            const secret = resolveSecret(c, secretEnvName);
            if (!secret) {
                throw new Error(
                    '[Cossack] Flash data requires a signing secret. Set APP_SECRET ' +
                        '(min 16 chars) in the Worker environment to use flash().',
                );
            }
            const expiresAt = Date.now() + maxAge * 1000;
            if (!Number.isSafeInteger(expiresAt)) {
                throw new RangeError('[Cossack] Flash maxAge exceeds the supported expiry range.');
            }
            const signed = await signValue<SignedFlashPayload>({
                format: 'cossack-flash',
                expiresAt,
                data: store.outgoing,
            }, secret);
            setCookie(c, COOKIE_NAME, signed, {
                httpOnly: true,
                secure: c.req.url.startsWith('https://'),
                sameSite: 'Lax',
                path: '/',
                maxAge,
            });
        }
    };
}

export const flashMiddleware = createFlashMiddleware();
