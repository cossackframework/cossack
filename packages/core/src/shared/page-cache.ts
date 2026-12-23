/**
 * Notify the client SPA (if present) after a server action has succeeded so it
 * can invalidate all cached route documents before a possible redirect.
 * Calling the framework-private hook when absent (SSR, tests) is a no-op.
 */
export function invalidateClientPageCache(): void {
    (globalThis as { __cossack_invalidatePageCache?: () => void }).__cossack_invalidatePageCache?.();
}
