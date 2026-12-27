import { getRequestContext } from '@cossackframework/core';
import { assertResponseHeadersMutable } from '@cossackframework/core/internal';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

const DEFAULT_COOKIE_NAME = 'cossack_sid';
const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_CONTEXT_KEY = 'session';
const SESSION_STORE_CONTEXT_KEY = 'sessionStore';

/** Implement this for your own session store, or use the one in `@cossackframework/database/cossack`. */
export interface SessionStore {
  create(ttlMs?: number): Promise<string>;
  has(sessionId: string): Promise<boolean>;
  load(sessionId: string): Promise<Record<string, unknown>>;
  get<T = unknown>(sessionId: string, key: string): Promise<T | undefined>;
  getAll(sessionId: string): Promise<Record<string, unknown>>;
  set(sessionId: string, key: string, value: unknown, ttlMs?: number): Promise<void>;
  unset(sessionId: string, key: string): Promise<void>;
  destroy(sessionId: string): Promise<void>;
  bindUser(sessionId: string, userId: string): Promise<void>;
  purgeExpired(): Promise<number>;
}

export interface SessionHandle {
  id(): string;
  get<T = unknown>(key: string): Promise<T | undefined>;
  getAll(): Promise<Record<string, unknown>>;
  set(key: string, value: unknown): Promise<void>;
  unset(key: string): Promise<void>;
  bindUser(userId: string): Promise<void>;
  destroy(): Promise<void>;
}

export interface SessionMiddlewareOptions {
  store?: SessionStore | ((context: Context) => SessionStore | Promise<SessionStore>);
  cookieName?: string;
  /** Milliseconds. Each write extends it. Defaults to 30 days. */
  ttl?: number;
  authCookieReader?: (
    context: Context,
  ) => string | undefined | Promise<string | undefined>;
  httpOnly?: boolean;
  /** `'auto'` (default) sets `Secure` for HTTPS requests. */
  secure?: boolean | 'auto';
  /** Turn on only behind a proxy that overwrites `X-Forwarded-Proto`. Defaults to false. */
  trustProxy?: boolean;
}

function isSecureRequest(context: Context, secure: boolean | 'auto', trustProxy: boolean): boolean {
  if (typeof secure === 'boolean') return secure;
  if (context.req.url.startsWith('https://')) return true;
  if (!trustProxy) return false;
  return context.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() === 'https';
}

async function resolveStore(
  context: Context,
  source: SessionMiddlewareOptions['store'],
): Promise<SessionStore> {
  const store = typeof source === 'function'
    ? await source(context)
    : source ?? context.get(SESSION_STORE_CONTEXT_KEY);
  if (!store) {
    throw new Error(
      '[Cossack] Session middleware requires a store. Pass { store } or set ' +
      '`sessionStore` in an earlier middleware.',
    );
  }
  return store as SessionStore;
}

export function createSessionMiddleware(
  options: SessionMiddlewareOptions = {},
): MiddlewareHandler {
  const cookieName = options.cookieName ?? DEFAULT_COOKIE_NAME;
  const ttl = options.ttl ?? DEFAULT_TTL_MS;
  const httpOnly = options.httpOnly ?? true;
  const secure = options.secure ?? 'auto';
  const trustProxy = options.trustProxy ?? false;

  return async (context, next) => {
    const store = await resolveStore(context, options.store);
    let sessionId: string | undefined;
    let authProvidedId = false;
    if (options.authCookieReader) {
      sessionId = await options.authCookieReader(context);
      authProvidedId = Boolean(sessionId);
    }
    if (!sessionId) sessionId = getCookie(context, cookieName);

    if (sessionId && !await store.has(sessionId)) {
      sessionId = undefined;
      authProvidedId = false;
    }
    let issuedAnonymousId = false;
    let written = false;
    if (!sessionId) {
      sessionId = await store.create(ttl);
      issuedAnonymousId = true;
    }

    let destroyed = false;
    const currentId = () => {
      if (destroyed) throw new Error('[Cossack] Session has been destroyed.');
      return sessionId!;
    };
    const current: SessionHandle = {
      id: currentId,
      get: <T = unknown>(key: string) => store.get<T>(currentId(), key),
      getAll: () => store.getAll(currentId()),
      async set(key, value) {
        await store.set(currentId(), key, value, ttl);
        written = true;
      },
      unset: (key) => store.unset(currentId(), key),
      async bindUser(userId) {
        assertResponseHeadersMutable(context, 'rotate a session');
        if (authProvidedId) throw new Error('[Cossack] Rotate auth-managed sessions through your auth provider.');
        const previous = currentId();
        const data = await store.getAll(previous);
        const replacement = await store.create(ttl);
        try {
          for (const [key, value] of Object.entries(data)) await store.set(replacement, key, value, ttl);
          await store.bindUser(replacement, userId);
          await store.destroy(previous);
        } catch (error) {
          await store.destroy(replacement);
          throw error;
        }
        sessionId = replacement;
        issuedAnonymousId = true;
      },
      async destroy() {
        assertResponseHeadersMutable(context, 'destroy a session');
        await store.destroy(currentId());
        destroyed = true;
      },
    };
    context.set(SESSION_CONTEXT_KEY, current);
    await next();

    if (destroyed && !authProvidedId) deleteCookie(context, cookieName, { path: '/' });
    if (!destroyed && (issuedAnonymousId || written) && !authProvidedId) {
      setCookie(context, cookieName, sessionId, {
        httpOnly,
        secure: isSecureRequest(context, secure, trustProxy),
        sameSite: 'Lax',
        path: '/',
        maxAge: Math.floor(ttl / 1000),
      });
    }
  };
}

export function session(): SessionHandle {
  const context = getRequestContext();
  const current = context?.get(SESSION_CONTEXT_KEY) as SessionHandle | undefined;
  if (!current) {
    throw new Error(
      '[Cossack] No session in scope. Register createSessionMiddleware() before ' +
      'auth and application handlers.',
    );
  }
  return current;
}
