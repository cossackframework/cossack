/** A download starts a navigation but never leaves the page, so stop waiting after this time. */
const STAY_MS = 10_000;
let leavingAt: number | undefined;
let watching = false;

export function watchPageExit(): void {
    if (watching || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    watching = true;
    const leave = () => { leavingAt = Date.now(); };
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', () => { leavingAt = undefined; });
    const navigation = (window as unknown as { navigation?: EventTarget }).navigation;
    navigation?.addEventListener?.('navigate', event => {
        const navigate = event as Event & { destination?: { sameDocument?: boolean }; downloadRequest?: string | null };
        if (navigate.destination?.sameDocument === false && !navigate.downloadRequest) leave();
    });
}

export function isLeavingPage(): boolean {
    return leavingAt !== undefined && Date.now() - leavingAt < STAY_MS;
}

export function resetPageExit(): void {
    leavingAt = undefined;
}
