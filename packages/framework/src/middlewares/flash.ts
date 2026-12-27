import type { MiddlewareHandler } from 'hono';
import { isTransportPath } from '../transport-routes.js';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { signValue, verifyValue } from '@cossackframework/core';
import { assertResponseHeadersMutable, keptFlash, type FlashStore } from '@cossackframework/core/internal';
import { ensureFlashAlsWired, runWithFlash } from '../flash-context.js';
import { getSseCoordinator, isCloudflareRuntime } from '../transports/sse.js';

const COOKIE_NAME = 'cossack_flash';
// Seconds. Long enough for one redirect.
const DEFAULT_MAX_AGE = 30;

interface SignedFlashPayload {
    format: 'cossack-flash';
    expiresAt: number;
    nonce: string;
    data: Record<string, unknown>;
}

const DEFAULT_PROCESS_FLASH_CLAIM_CAPACITY = 10_000;
type FlashClaimExpiry = { nonce: string; expiresAt: number };
const processFlashClaims = new Map<string, number>();
const processFlashClaimExpiries: FlashClaimExpiry[] = [];
let processFlashClaimCapacity = DEFAULT_PROCESS_FLASH_CLAIM_CAPACITY;

function pushFlashClaimExpiry(entry: FlashClaimExpiry): void {
    const heap = processFlashClaimExpiries;
    let index = heap.push(entry) - 1;
    while (index > 0) {
        const parent = Math.floor((index - 1) / 2);
        if (heap[parent].expiresAt <= entry.expiresAt) break;
        heap[index] = heap[parent];
        index = parent;
    }
    heap[index] = entry;
}

function popFlashClaimExpiry(): FlashClaimExpiry | undefined {
    const heap = processFlashClaimExpiries;
    const first = heap[0];
    const last = heap.pop();
    if (!first || !last || heap.length === 0) return first;

    let index = 0;
    while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        if (left >= heap.length) break;
        const child = right < heap.length && heap[right].expiresAt < heap[left].expiresAt ? right : left;
        if (heap[child].expiresAt >= last.expiresAt) break;
        heap[index] = heap[child];
        index = child;
    }
    heap[index] = last;
    return first;
}

function purgeExpiredProcessFlashClaims(now: number): void {
    while (processFlashClaimExpiries[0]?.expiresAt <= now) {
        const expired = popFlashClaimExpiry()!;
        if (processFlashClaims.get(expired.nonce) === expired.expiresAt) {
            processFlashClaims.delete(expired.nonce);
        }
    }
}

function claimProcessFlash(nonce: string, expiresAt: number): 'claimed' | 'replayed' | 'full' {
    const now = Date.now();
    purgeExpiredProcessFlashClaims(now);
    if (expiresAt <= now) return 'replayed';
    if (processFlashClaims.has(nonce)) return 'replayed';
    if (processFlashClaims.size >= processFlashClaimCapacity) return 'full';

    // Keep the check and this insert without an await between them.
    processFlashClaims.set(nonce, expiresAt);
    pushFlashClaimExpiry({ nonce, expiresAt });
    return 'claimed';
}

export function __resetProcessFlashClaimsForTests(capacity = DEFAULT_PROCESS_FLASH_CLAIM_CAPACITY): void {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError('Flash claim capacity must be positive.');
    processFlashClaims.clear();
    processFlashClaimExpiries.length = 0;
    processFlashClaimCapacity = capacity;
}

function isSignedFlashPayload(value: unknown): value is SignedFlashPayload {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const payload = value as Record<string, unknown>;
    return payload.format === 'cossack-flash' &&
        Number.isSafeInteger(payload.expiresAt) && (payload.expiresAt as number) > Date.now() &&
        typeof payload.nonce === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.nonce) &&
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
                if (isSignedFlashPayload(payload)) {
                    if (transport) {
                        incoming = payload.data;
                    } else {
                        const coordinator = getSseCoordinator(c.env);
                        if (!coordinator && isCloudflareRuntime()) {
                            deleteCookie(c, COOKIE_NAME, { path: '/' });
                            return c.json({ code: 'COSSACK_FLASH_REPLAY_UNAVAILABLE',
                                error: 'Flash data is temporarily unavailable.' }, 503);
                        }
                        if (coordinator) {
                            try {
                                const accepted = await coordinator.getByName(`cossack.flash.v1:${payload.nonce}`)
                                    .claimFlash(payload.nonce, payload.expiresAt);
                                if (accepted) incoming = payload.data;
                            } catch {
                                deleteCookie(c, COOKIE_NAME, { path: '/' });
                                return c.json({ code: 'COSSACK_FLASH_REPLAY_UNAVAILABLE',
                                    error: 'Flash data is temporarily unavailable.' }, 503);
                            }
                        } else {
                            const claimed = claimProcessFlash(payload.nonce, payload.expiresAt);
                            if (claimed === 'full') {
                                deleteCookie(c, COOKIE_NAME, { path: '/' });
                                return c.json({ code: 'COSSACK_FLASH_REPLAY_UNAVAILABLE',
                                    error: 'Flash data is temporarily unavailable.' }, 503);
                            }
                            if (claimed === 'claimed') incoming = payload.data;
                        }
                    }
                }
            }
            if (!transport || !Object.keys(incoming).length) deleteCookie(c, COOKIE_NAME, { path: '/' });
        }

        const store: FlashStore = { outgoing: {}, incoming,
            assertWritable: () => {
                assertResponseHeadersMutable(c, 'write flash data');
                if (isCloudflareRuntime() && !getSseCoordinator(c.env)) {
                    throw new Error('[Cossack] Flash data on Cloudflare requires the SseDurableObject Durable Object.');
                }
            } };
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
                nonce: crypto.randomUUID(),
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
