export function invalidateClientPageCache(): void {
    (globalThis as { __cossack_invalidatePageCache?: () => void }).__cossack_invalidatePageCache?.();
}
