import type { Context } from 'hono';
import {
    getCookie,
    getSignedCookie,
    setCookie,
    deleteCookie,
} from 'hono/cookie';
import { isServer } from './environment';
import { assertResponseHeadersMutable, getRequestContext } from './request-context';

export type CookieOptions = Parameters<typeof setCookie>[3];

function requireContext(): Context {
    const c = getRequestContext();
    if (!c) {
        throw new Error(
            '[Cossack] No request context in scope. `cookie()` must be called within a ' +
                'request handler (the request-context middleware wraps every request).',
        );
    }
    return c;
}

/** Read and write cookies of the current request. Throws outside a request. */
export function cookie() {
    if (!isServer) throw new Error('[Cossack] `cookie()` works only on the server. Call it in a @Server method or a middleware.');
    const c = requireContext();
    return {
        get(name: string): string | undefined {
            return getCookie(c, name);
        },
        /** Returns undefined when the cookie is missing or its signature is wrong. */
        async getSigned(secret: string, name: string): Promise<string | undefined> {
            // Hono returns `false` for a wrong signature.
            const value = await getSignedCookie(c, secret, name);
            return value === false ? undefined : value;
        },
        set(name: string, value: string, options?: CookieOptions): void {
            assertResponseHeadersMutable(c, 'set a cookie');
            setCookie(c, name, value, options);
        },
        delete(name: string, options?: Pick<NonNullable<CookieOptions>, 'path' | 'domain' | 'secure' | 'sameSite' | 'prefix'>): void {
            assertResponseHeadersMutable(c, 'delete a cookie');
            deleteCookie(c, name, options);
        },
    };
}
