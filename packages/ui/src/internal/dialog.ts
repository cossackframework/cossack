import { PreventDefaultResult, preventDefault, type nothing } from '@cossackframework/renderer';
import type { GlobalAttributes, ControlEvent } from '../native-attributes';

export type DialogControlProps = Omit<GlobalAttributes<HTMLDialogElement>, 'role' | 'aria-modal' | 'tabindex'> & {
    /** Set it to false in onOpenChange, or the dialog opens again. */
    open?: boolean;
    /** Open at the start when `open` is not set. */
    defaultOpen?: boolean;
    closeOnBackdrop?: boolean;
    closeOnEscape?: boolean;
    /** Called when the user closes the dialog, not when you do. */
    onOpenChange?: (open: boolean, event: ControlEvent<HTMLDialogElement>) => unknown;
};
type Listener<E extends Event> = ((event: E) => unknown) | PreventDefaultResult | null | typeof nothing | undefined;
function invoke<E extends Event>(listener: Listener<E>, event: E) {
    if (typeof listener === 'function') listener(event);
    else if (listener instanceof PreventDefaultResult) listener.handler.call(event.currentTarget, event);
}
function compose<E extends Event>(own: (event: E) => void, supplied: Listener<E>) {
    const listener: EventListener = event => { invoke(supplied, event as E); if (!event.defaultPrevented) own(event as E); };
    return supplied instanceof PreventDefaultResult ? preventDefault(listener, { novalidate: supplied.novalidate }) : listener;
}

function supportsClosedBy() {
    return typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
}

export type DialogControllerOptions = {
    nativeLightDismiss?: boolean;
};

export class DialogController {
    private element?: HTMLDialogElement;
    private initialOpen?: boolean;
    private localOpen?: boolean;
    private programmaticCloses = 0;
    private generation = 0;
    private pointerOutside = false;
    constructor(private read: () => DialogControlProps, private update: () => Promise<unknown>, private options: DialogControllerOptions = {}) {}

    /** `none` also blocks the back gesture and repeated Esc presses, which the cancel event does not. */
    closedBy(): 'any' | 'none' | undefined {
        const props = this.read();
        if (props.closeOnEscape === false) return 'none';
        if (this.options.nativeLightDismiss && props.closeOnBackdrop !== false) return 'any';
        return undefined;
    }
    private scriptLightDismiss() {
        return this.read().closeOnBackdrop !== false && !(this.closedBy() === 'any' && supportsClosedBy());
    }

    connect(element: HTMLDialogElement) {
        if (this.element !== element) { this.disconnect(); this.element = element; }
        this.initialOpen ??= !!this.read().defaultOpen;
        const generation = this.generation;
        queueMicrotask(() => { if (generation === this.generation && element === this.element) this.sync(); });
    }
    sync() {
        const element = this.element;
        if (!element?.isConnected) return;
        const wanted = this.read().open ?? this.localOpen ?? this.initialOpen ?? false;
        if (wanted && !element.matches(':modal')) {
            if (element.open) { this.programmaticCloses++; element.close(); }
            element.returnValue = '';
            element.showModal();
        } else if (!wanted && element.open) {
            this.programmaticCloses++;
            element.close();
        }
    }
    close() { if (this.element?.open) this.element.close(); }
    private outside(event: MouseEvent) {
        const element = this.element, panel = element?.querySelector<HTMLElement>('[data-dialog-panel]');
        if (!element || !panel || event.target !== element) return false;
        const bounds = panel.getBoundingClientRect();
        return event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom;
    }
    events() {
        const props = this.read();
        const nativeClose = props['@close'];
        const closed: EventListener = event => {
            const element = event.currentTarget as HTMLDialogElement;
            if (element !== this.element) return;
            const controlledClose = this.programmaticCloses > 0;
            if (controlledClose) this.programmaticCloses--;
            // The close event comes late, so the dialog can be open again.
            const stale = element.open;
            if (!stale) this.localOpen = false;
            const generation = this.generation;
            try {
                if (!controlledClose && !stale) this.read().onOpenChange?.(false, event as ControlEvent<HTMLDialogElement>);
            } finally {
                try { invoke(nativeClose, event as ControlEvent<HTMLDialogElement>); }
                finally {
                    void this.update().then(() => { if (generation === this.generation && this.element === element) this.sync(); });
                }
            }
        };
        return {
            '@close': nativeClose instanceof PreventDefaultResult ? preventDefault(closed, { novalidate: nativeClose.novalidate }) : closed,
            '@cancel': compose<ControlEvent<HTMLDialogElement>>(event => { if (this.read().closeOnEscape === false) event.preventDefault(); }, props['@cancel']),
            '@pointerdown': compose<ControlEvent<HTMLDialogElement, PointerEvent>>(event => { this.pointerOutside = event.button === 0 && this.scriptLightDismiss() && this.outside(event); }, props['@pointerdown']),
            '@click': compose<ControlEvent<HTMLDialogElement, PointerEvent>>(event => {
                const outside = this.pointerOutside;
                this.pointerOutside = false;
                if (event.detail > 0 && outside && this.scriptLightDismiss() && this.outside(event)) this.close();
            }, props['@click']),
        };
    }
    disconnect() {
        const element = this.element;
        this.element = undefined;
        this.generation++;
        this.programmaticCloses = 0;
        this.pointerOutside = false;
        if (element?.open) element.close();
    }
}
