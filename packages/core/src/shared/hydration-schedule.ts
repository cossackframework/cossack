/**
 * Splits the hydration of the first page into tasks, so that the browser can answer input between components.
 * Only the framework's client start turns this on. Then a component that takes over server HTML waits for the next task
 * when the current one has used its time. A page that hydrates within the time still does so in one task.
 */
const SLICE_MS = 10;

let active = false;
let sliceEnd = 0;
let nextSlice: Promise<void> | undefined;
const waiting = new Set<object>();
let settled: (() => void) | undefined;

function yieldToBrowser(): Promise<void> {
    const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
    return typeof scheduler?.yield === 'function' ? scheduler.yield() : new Promise(resolve => setTimeout(resolve));
}

/** Starts the schedule. Call `finishHydration()` after the first render to know when every component is done. */
export function startHydration(): void {
    active = true;
    sliceEnd = performance.now() + SLICE_MS;
}

/** Resolves when no component waits. A component adds its children before it leaves, so none is missed. */
export async function finishHydration(): Promise<void> {
    if (active && waiting.size) await new Promise<void>(resolve => { settled = resolve; });
    active = false;
}

export function enterHydration(component: object): void {
    if (active) waiting.add(component);
}

export function leaveHydration(component: object): void {
    if (waiting.delete(component) && !waiting.size) {
        settled?.();
        settled = undefined;
    }
}

/**
 * The wait before a component's first render, or `undefined` when it can render now.
 * Ask again after each wait and render in the same microtask: a component before this one may have used the new slice.
 */
export function hydrationWait(component: object): Promise<void> | undefined {
    if (!waiting.has(component) || performance.now() < sliceEnd) return undefined;
    return nextSlice ??= yieldToBrowser().then(() => {
        nextSlice = undefined;
        sliceEnd = performance.now() + SLICE_MS;
    });
}
