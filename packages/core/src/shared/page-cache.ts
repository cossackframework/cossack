export function invalidateClientPageCache(): void {
    (globalThis as { __cossack_invalidatePageCache?: () => void }).__cossack_invalidatePageCache?.();
}

/** Change the page without a reload when the target is another page of this site. */
export function followServerRedirect(location: string): void {
    const navigate = (globalThis as { __cossack_navigate?: (url: string) => unknown }).__cossack_navigate;
    if (navigate) {
        const { origin, pathname, search } = window.location;
        const target = new URL(location, window.location.href);
        if (target.origin === origin && (target.pathname !== pathname || target.search !== search)) {
            void navigate(target.pathname + target.search + target.hash);
            return;
        }
    }
    window.location.href = location;
}
