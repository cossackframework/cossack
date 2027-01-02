import type { Context, MiddlewareHandler } from 'hono';
import { endpoint, type EndpointHandler } from './endpoint';
import { AuthError, type AuthErrorCode } from './errors';

/** Do not put a session ID or token in `data`. */
export interface AuthRealtimeIdentity {
    version: 1;
    provider: string;
    data: unknown;
}

export interface AuthRealtimeProvider {
    key: string;
    capture: (sessionId: string, userId: string, c: Context) => unknown | Promise<unknown>;
    validate: (data: unknown, c: Context) => Promise<string | null>;
}

export interface AuthProvider<User> {
    extractSessionId: (c: Context) => string | undefined | Promise<string | undefined>;
    validateSessionId: (sessionId: string, c: Context) => Promise<string | null>;
    resolveUserById: (userId: string, c: Context) => Promise<User | null>;
    createSession?: (user: User, c: Context) => Promise<{ headers: Headers }>;
    realtime?: AuthRealtimeProvider;
    /** When a session read throws: `guest` (default) continues without a user, `fail` answers 500. */
    sessionFailure?: 'guest' | 'fail';
}

export type SessionCreator<User> = (user: User, c: Context) => Promise<{ headers: Headers }>;

export type LoginHandlerOptions<User> = {
    /** Return null to refuse, or a `Response` to answer instead, such as a second-factor request. */
    validateCredentials: (credentials: any, c: Context) => Promise<User | null | Response>;
    createSession?: SessionCreator<User>;
};

export type AuthKit<User> = {
    middleware: MiddlewareHandler<{ Variables: {
        user?: User;
        'cossack.realtimeIdentity'?: unknown;
        'cossack.captureRealtimeIdentity'?: () => Promise<AuthRealtimeIdentity>;
    } }>;
    /** Accepts same-origin requests with a JSON object body only. */
    createLoginHandler: (options: LoginHandlerOptions<User>) => EndpointHandler;
    createSession?: SessionCreator<User>;
};

function isSameOriginRequest(c: Context): boolean {
    // Under `Referrer-Policy: no-referrer`, a same-origin POST sends `Origin: null`.
    const site = c.req.header('sec-fetch-site')?.toLowerCase();
    if (site === 'same-origin' || site === 'none') return true;
    if (site !== undefined && site !== 'same-site') return false;
    const origin = c.req.header('origin');
    if (origin === undefined) return true;
    let url: URL;
    try { url = new URL(c.req.url); } catch { return false; }
    if (origin === url.origin) return true;
    return c.req.header('x-forwarded-proto')?.toLowerCase() === 'https' && origin === `https://${url.host}`;
}

/** An unread request body breaks the next request on a keep-alive connection. */
async function discardBody(request: Request, limit = 64 * 1024): Promise<void> {
    if (!request.body || request.bodyUsed || request.body.locked) return;
    const reader = request.body.getReader();
    let size = 0;
    try {
        while (true) {
            const next = await reader.read();
            if (next.done || (size += next.value.byteLength) > limit) break;
        }
    } catch { } finally {
        await settledCancel(reader);
        reader.releaseLock();
    }
}

async function settledCancel(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([reader.cancel().catch(() => {}), new Promise(resolve => { timer = setTimeout(resolve, 1000); })]);
    clearTimeout(timer);
}

export const LOGIN_BODY_MAX_BYTES = 64 * 1024;

class BodyTooLarge extends Error {}

/** Do not cancel an oversized stream here: that breaks the next request on a Workers connection. */
async function readJsonBody(request: Request, limit: number): Promise<unknown> {
    const declared = request.headers.get('content-length')?.trim();
    if (declared && /^\d+$/.test(declared) && Number(declared) > limit) throw new BodyTooLarge();
    if (!request.body) return JSON.parse('');
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        while (true) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > limit) throw new BodyTooLarge();
            chunks.push(next.value);
        }
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(bytes));
}

function isJsonContentType(value: string | undefined): boolean {
    return value !== undefined && value.split(';')[0]!.trim().toLowerCase() === 'application/json';
}

export function createAuth<User>(provider: AuthProvider<User>): AuthKit<User> {
    if (provider.realtime && (typeof provider.realtime.key !== 'string' || !/^[a-z][a-z0-9._-]{0,63}$/.test(provider.realtime.key))) {
        throw new TypeError('Realtime auth needs a stable provider key.');
    }
    if (provider.sessionFailure !== undefined && provider.sessionFailure !== 'guest' && provider.sessionFailure !== 'fail') {
        throw new TypeError("sessionFailure must be 'guest' or 'fail'.");
    }
    const sessionReadFailed = (code: AuthErrorCode, hint: string, cause: unknown): void => {
        if (provider.sessionFailure === 'fail') throw new AuthError(code, { cause });
        console.warn(`[Cossack Auth] ${code}: continuing as guest. ${hint}`);
    };
    const middleware: AuthKit<User>['middleware'] = async (c, next) => {
        c.set('user', undefined);
        c.set('cossack.captureRealtimeIdentity', undefined);
        const restored: unknown = c.get('cossack.realtimeIdentity');
        if (restored !== undefined) {
            const matchesProvider = provider.realtime && restored && typeof restored === 'object' &&
                !Array.isArray(restored) && (restored as AuthRealtimeIdentity).version === 1 &&
                (restored as AuthRealtimeIdentity).provider === provider.realtime.key && Object.hasOwn(restored, 'data');
            try {
                const userId = matchesProvider
                    ? await provider.realtime!.validate((restored as AuthRealtimeIdentity).data, c) : null;
                if (userId) c.set('user', await provider.resolveUserById(userId, c) ?? undefined);
            } catch {
                console.warn('[Cossack Auth] COSSACK_AUTH_REALTIME_VALIDATION_FAILED: continuing as guest. Check realtime session storage.');
            }
            return await next();
        }
        let sessionId: string | undefined;
        try { sessionId = await provider.extractSessionId(c); }
        catch (error) {
            sessionReadFailed('COSSACK_AUTH_SESSION_EXTRACTION_FAILED', 'Check session extraction.', error);
            return await next();
        }
        if (!sessionId) {
            return await next();
        }

        let userId: string | null;
        try {
            userId = await provider.validateSessionId(sessionId, c);
        } catch (error) {
            sessionReadFailed('COSSACK_AUTH_SESSION_VALIDATION_FAILED', 'Check session storage and validation.', error);
            return await next();
        }
        if (!userId) {
            return await next();
        }

        let user: User | null;
        try {
            user = await provider.resolveUserById(userId, c);
        } catch (error) {
            sessionReadFailed('COSSACK_AUTH_USER_RESOLUTION_FAILED', 'Check user lookup.', error);
            return await next();
        }
        if (user) {
            c.set('user', user);
            if (provider.realtime) {
                c.set('cossack.captureRealtimeIdentity', async (): Promise<AuthRealtimeIdentity> => ({
                    version: 1, provider: provider.realtime!.key,
                    data: await provider.realtime!.capture(sessionId!, userId!, c),
                }));
            }
        }

        await next();
    };

    const createLoginHandler = (loginOptions: LoginHandlerOptions<User>): EndpointHandler => {
        return endpoint(async c => {
            if (!isSameOriginRequest(c)) {
                await discardBody(c.req.raw);
                return c.json({ error: 'Cross-site login requests are not allowed' }, 403);
            }
            if (!isJsonContentType(c.req.header('content-type'))) {
                await discardBody(c.req.raw);
                return c.json({ error: 'Login requires Content-Type: application/json' }, 415);
            }
            let credentials: unknown;
            try { credentials = await readJsonBody(c.req.raw, LOGIN_BODY_MAX_BYTES); }
            catch (error) {
                if (error instanceof BodyTooLarge) return c.json({ error: 'Login body too large' }, 413);
                return c.json({ error: 'Malformed JSON body' }, 400);
            }
            if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
                return c.json({ error: 'Credentials must be a JSON object' }, 400);
            }
            const user = await loginOptions.validateCredentials(credentials, c);

            if (!user) {
                return c.json({ error: 'Invalid credentials' }, 401);
            }
            if (user instanceof Response) return user;

            const sessionCreator = loginOptions.createSession ?? provider.createSession;
            if (!sessionCreator) {
                return c.json(
                    { error: 'No createSession configured: provide it in LoginHandlerOptions or on the AuthProvider.' },
                    500,
                );
            }
            const { headers } = await sessionCreator(user, c);
            const response = c.json({ success: true });

            headers.forEach((value, key) => {
                response.headers.append(key, value);
            });

            return response;
        });
    };

    return { middleware, createLoginHandler, createSession: provider.createSession };
}
