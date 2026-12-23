const TABBABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled]):not([tabindex="-1"])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"]):not([disabled])',
    '[contenteditable="true"]',
    'audio[controls]',
    'video[controls]',
    'details > summary:first-child',
]
    .join(",");

export function getTabbable(root: HTMLElement): HTMLElement[] {
    const elements = Array.from(
        root.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR),
    );
    return elements.filter((el) => {
        if (el.hasAttribute("disabled")) return false;
        if (el.getAttribute("aria-hidden") === "true") return false;
        // `offsetParent` is also null for visible elements with `position: fixed`.
        if (!el.offsetParent && el.getClientRects().length === 0) return false;
        return true;
    });
}

export function focusFirst(root: HTMLElement): void {
    const tabbable = getTabbable(root);
    if (tabbable.length > 0) {
        tabbable[0].focus();
    } else {
        root.focus();
    }
}

export function focusLast(root: HTMLElement): void {
    const tabbable = getTabbable(root);
    if (tabbable.length > 0) {
        tabbable[tabbable.length - 1].focus();
    } else {
        root.focus();
    }
}

export function focusNext(
    root: HTMLElement,
    opts?: { reverse?: boolean; from?: HTMLElement | null },
): void {
    const tabbable = getTabbable(root);
    if (tabbable.length === 0) return;

    const reverse = opts?.reverse ?? false;
    const current =
        opts?.from ?? (document.activeElement as HTMLElement | null);

    if (!current || !root.contains(current)) {
        if (reverse) tabbable[tabbable.length - 1].focus();
        else tabbable[0].focus();
        return;
    }

    const currentIndex = tabbable.indexOf(current);
    if (currentIndex === -1) {
        if (reverse) tabbable[tabbable.length - 1].focus();
        else tabbable[0].focus();
        return;
    }

    let nextIndex: number;
    if (reverse) {
        nextIndex = currentIndex <= 0 ? tabbable.length - 1 : currentIndex - 1;
    } else {
        nextIndex = currentIndex >= tabbable.length - 1 ? 0 : currentIndex + 1;
    }
    tabbable[nextIndex].focus();
}

/** Keep Tab focus inside `root`. Call the returned function to stop and to restore focus. */
export function focusTrap(root: HTMLElement): () => void {
    const previouslyFocused = document.activeElement as HTMLElement | null;

    function handleKeydown(e: KeyboardEvent) {
        if (e.key !== "Tab") return;
        const tabbable = getTabbable(root);
        if (tabbable.length === 0) {
            e.preventDefault();
            root.focus();
            return;
        }

        const first = tabbable[0];
        const last = tabbable[tabbable.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
            if (active === first || !root.contains(active)) {
                e.preventDefault();
                last.focus();
            }
        } else {
            if (active === last || !root.contains(active)) {
                e.preventDefault();
                first.focus();
            }
        }
    }

    root.addEventListener("keydown", handleKeydown);

    focusFirst(root);

    return () => {
        root.removeEventListener("keydown", handleKeydown);
        if (previouslyFocused && typeof previouslyFocused.focus === "function") {
            try {
                previouslyFocused.focus();
            } catch {
            }
        }
    };
}
