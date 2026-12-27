export type NavigateOutcome = 'completed' | 'superseded' | 'canceled' | 'redirected' | 'failed';

export interface NavigateResult {
    readonly outcome: NavigateOutcome;
    readonly url: string;
    readonly error?: unknown;
}

export interface NavigateOptions {
    history?: 'push' | 'replace';
    /** View Transition types, for the CSS selector `:active-view-transition-type()`. */
    types?: string[];
    /** `auto` scrolls to the fragment or the top, and back or forward restores the old position. */
    scroll?: NavigationScrollBehavior;
    navigationType?: NavigationType;
}

export type NavigationScrollBehavior = 'auto' | 'top' | 'preserve';
export type NavigationType = 'push' | 'replace' | 'traverse';

export interface ScrollPosition {
    x: number;
    y: number;
}

const COSSACK_NAVIGATION_STATE = '__cossackNavigation';

type NavigationHistoryState = Record<string, unknown> & {
    [COSSACK_NAVIGATION_STATE]?: {
        scroll?: ScrollPosition;
        location?: NavigationHistoryLocation;
    };
};

export interface NavigationHistoryLocation {
    readonly group: string;
    readonly position: number;
}

export function getNavigationHistoryLocation(state: unknown): NavigationHistoryLocation | undefined {
    if (!isRecord(state)) return undefined;
    const navigation = state[COSSACK_NAVIGATION_STATE];
    if (!isRecord(navigation) || !isRecord(navigation.location)) return undefined;
    const { group, position } = navigation.location;
    if (typeof group !== 'string' || !group || !Number.isSafeInteger(position) || (position as number) < 0) return undefined;
    return { group, position: position as number };
}

export function navigationHistoryStateAt(state: unknown, location: NavigationHistoryLocation): NavigationHistoryState {
    const base: NavigationHistoryState = isRecord(state) ? { ...state } : {};
    const existing = isRecord(base[COSSACK_NAVIGATION_STATE]) ? base[COSSACK_NAVIGATION_STATE] : {};
    base[COSSACK_NAVIGATION_STATE] = { ...existing, location: { ...location } };
    return base;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function historyStateWithScroll(state: unknown, scroll: ScrollPosition): NavigationHistoryState {
    const base: NavigationHistoryState = isRecord(state) ? { ...state } : {};
    const existing = isRecord(base[COSSACK_NAVIGATION_STATE])
        ? base[COSSACK_NAVIGATION_STATE]
        : {};
    base[COSSACK_NAVIGATION_STATE] = { ...existing, scroll };
    return base;
}

export function saveCurrentScrollPosition(): void {
    if (typeof window === 'undefined') return;
    window.history.replaceState(
        historyStateWithScroll(window.history.state, { x: window.scrollX, y: window.scrollY }),
        '',
        window.location.href,
    );
}

export function createNavigationHistoryState(): NavigationHistoryState {
    if (typeof window === 'undefined') return {};
    return historyStateWithScroll({}, { x: window.scrollX, y: window.scrollY });
}

export function getSavedScrollPosition(state: unknown): ScrollPosition | undefined {
    if (!isRecord(state)) return undefined;
    const navigationState = state[COSSACK_NAVIGATION_STATE];
    if (!isRecord(navigationState) || !isRecord(navigationState.scroll)) return undefined;
    const { x, y } = navigationState.scroll;
    return typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined;
}

function scrollToPosition(position: ScrollPosition): void {
    window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
}

function scrollToUrlTarget(url: string): 'fragment' | 'fragment-missing' | 'top' {
    const { hash } = new URL(url, window.location.href);
    if (hash) {
        let fragment = hash.slice(1);
        try {
            fragment = decodeURIComponent(fragment);
        } catch {
        }

        const target = document.getElementById(fragment)
            ?? document.getElementsByName(fragment)[0];
        if (target) {
            target.scrollIntoView({ block: 'start', behavior: 'instant' });
            return 'fragment';
        }
    }

    scrollToPosition({ x: 0, y: 0 });
    return hash ? 'fragment-missing' : 'top';
}

export function applyNavigationScroll(
    url: string,
    behavior: NavigationScrollBehavior,
    navigationType: NavigationType,
): 'unavailable' | 'preserve' | 'history' | 'top' | 'fragment' | 'fragment-missing' {
    if (typeof window === 'undefined') return 'unavailable';
    if (behavior === 'preserve') return 'preserve';

    if (behavior === 'auto' && navigationType === 'traverse') {
        const saved = getSavedScrollPosition(window.history.state);
        if (saved) {
            scrollToPosition(saved);
            return 'history';
        }
    }

    if (behavior === 'top') {
        scrollToPosition({ x: 0, y: 0 });
        return 'top';
    }

    return scrollToUrlTarget(url);
}

export function supportsViewTransitions(): boolean {
    return typeof document !== 'undefined' &&
        typeof (document as any).startViewTransition === 'function';
}

/** Older browsers accept only a callback and no `types`. */
let _supportsVtTypes: boolean | undefined;
export function supportsViewTransitionTypes(): boolean {
    if (_supportsVtTypes !== undefined) return _supportsVtTypes;
    try {
        _supportsVtTypes =
            typeof CSS !== 'undefined' &&
            typeof CSS.supports === 'function' &&
            CSS.supports('selector(:active-view-transition-type(x))');
    } catch {
        _supportsVtTypes = false;
    }
    return _supportsVtTypes;
}

export function enableClientNavigation(
    onNavigate: (url: string, options?: NavigateOptions) => Promise<boolean | NavigateResult>,
    onPreFetch?: (url: string) => Promise<void>
) {
    const localHref = (target: HTMLAnchorElement): string | undefined => {
        const href = target.getAttribute('href');
        if (!href || href.startsWith('#') || target.hasAttribute('target') || target.hasAttribute('download')) return undefined;
        let url: URL;
        try {
            url = new URL(href, window.location.href);
        } catch {
            return undefined;
        }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
        if (url.origin !== window.location.origin) return undefined;
        return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href.trim()) ? url.pathname + url.search + url.hash : href;
    };

    const readTransitionTypes = (target: HTMLAnchorElement): string[] | undefined => {
        const raw = target.dataset.transitionTypes;
        if (!raw) return undefined;
        const types = raw.split(/\s+/).filter(Boolean);
        return types.length ? types : undefined;
    };

    const readScrollBehavior = (target: HTMLAnchorElement): NavigationScrollBehavior | undefined => {
        const value = target.dataset.scroll;
        return value === 'auto' || value === 'top' || value === 'preserve'
            ? value
            : undefined;
    };

    const handleClick = async (e: MouseEvent) => {
        // A component that handles its own link calls `preventDefault()`.
        if (
            e.defaultPrevented ||
            e.button !== 0 ||
            e.metaKey ||
            e.ctrlKey ||
            e.shiftKey ||
            e.altKey
        ) {
            return;
        }

        const target = (e.target as Element).closest('a');
        const href = target ? localHref(target) : undefined;
        if (!target || href === undefined) return;
        e.preventDefault();

        const options: NavigateOptions | undefined = (() => {
            const types = readTransitionTypes(target);
            const scroll = readScrollBehavior(target);
            return types || scroll ? { types, scroll } : undefined;
        })();

        await onNavigate(href, options);
    };
    document.addEventListener('click', handleClick);

    let prefetchTimeout: any;
    const handlePrefetch = (e: Event) => {
        const target = (e.target as Element).closest('a');
        const href = target && onPreFetch ? localHref(target) : undefined;
        if (href === undefined || !onPreFetch) return;

        clearTimeout(prefetchTimeout);
        prefetchTimeout = setTimeout(() => {
            onPreFetch(href);
        }, 50);
    };
    document.addEventListener('mouseover', handlePrefetch);
    document.addEventListener('touchstart', handlePrefetch, { passive: true });
    // The visitor scrolls and does not tap.
    const cancelPrefetch = () => clearTimeout(prefetchTimeout);
    document.addEventListener('touchmove', cancelPrefetch, { passive: true });

    const handlePopState = async () => {
        await onNavigate(
            window.location.pathname + window.location.search + window.location.hash,
            { navigationType: 'traverse' },
        );
    };
    window.addEventListener('popstate', handlePopState);

    return () => {
        clearTimeout(prefetchTimeout);
        document.removeEventListener('click', handleClick);
        document.removeEventListener('mouseover', handlePrefetch);
        document.removeEventListener('touchstart', handlePrefetch);
        document.removeEventListener('touchmove', cancelPrefetch);
        window.removeEventListener('popstate', handlePopState);
    };
}
