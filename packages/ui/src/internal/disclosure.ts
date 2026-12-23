import { PreventDefaultResult, preventDefault, isTemplateResult, type ReactiveControllerHost, type TemplateResult } from '@cossackframework/renderer';
import type { GlobalAttributes, ButtonAttributes, ControlEvent } from '../native-attributes';

export type DisclosureTriggerProps = Omit<ButtonAttributes, 'id' | 'type' | 'role' | 'disabled' | '?disabled' | 'aria-expanded' | 'aria-controls' | 'popovertarget' | 'popovertargetaction'>;
export type DisclosurePanelProps = Omit<GlobalAttributes<HTMLDivElement>, 'id' | 'style' | 'inert' | '?inert' | 'hidden' | '?hidden' | 'aria-hidden' | '@beforematch'>;
export type DisclosureProps = Omit<GlobalAttributes<HTMLDivElement>, 'id'> & {
    id: string;
    open?: boolean;
    defaultOpen?: boolean;
    disabled?: boolean;
    /** Called with the new state. Update `open` if you control it. */
    onOpenChange?: (open: boolean) => unknown;
    triggerProps?: DisclosureTriggerProps;
    panelProps?: DisclosurePanelProps;
};
export function validateDisclosure(id: string, label: string | TemplateResult) {
    if (typeof id !== 'string' || !id || /\s/.test(id)) throw new Error('Disclosure requires a nonempty, whitespace-free id.');
    if (isTemplateResult(label)) return;
    if (typeof label !== 'string' || !label.trim()) throw new Error('Disclosure requires nonempty trigger text or a template.');
}
export function disclosureClick(supplied: DisclosureTriggerProps['@click'], toggle: () => void) {
    const listener: EventListener = event => {
        if (typeof supplied === 'function') supplied(event as ControlEvent<HTMLButtonElement, PointerEvent>);
        else if (supplied instanceof PreventDefaultResult) supplied.handler.call(event.currentTarget, event);
        if (!event.defaultPrevented) toggle();
    };
    return supplied instanceof PreventDefaultResult ? preventDefault(listener, { novalidate: supplied.novalidate }) : listener;
}
export function restoreDisclosureFocus(open: boolean, panel?: HTMLElement, trigger?: HTMLButtonElement) {
    if (!open && panel?.contains(panel.ownerDocument.activeElement) && trigger?.isConnected && !trigger.matches(':disabled')) trigger.focus({ preventScroll: true });
}

export function disclosureStyle(open: boolean): string {
    return `height: ${open ? "auto" : "0"}; overflow: ${open ? "visible" : "hidden"};`;
}

/** `until-found` lets the browser's page search open the panel. */
export function disclosureHidden(open: boolean, disabled?: boolean): boolean | "until-found" {
    return open ? false : disabled ? true : "until-found";
}

export class DisclosureController {
    private open?: boolean;
    private animation?: Animation;
    private concealed: string | null = null;

    constructor(
        host: ReactiveControllerHost,
        private read: () => {
            open: boolean;
            wrapper: HTMLElement | undefined;
            content: HTMLElement | undefined;
        },
    ) {
        host.addController(this);
    }

    hostUpdated() {
        const { open, wrapper, content } = this.read();
        if (!wrapper || !content || open === this.open) return;

        // A panel with `hidden` measures as empty, so remove it until the animation ends.
        const concealed = open ? null : wrapper.getAttribute("hidden") ?? this.concealed ?? "until-found";
        if (!open) wrapper.removeAttribute("hidden");

        const from = this.animation
            ? wrapper.getBoundingClientRect().height
            : this.open ? content.getBoundingClientRect().height : 0;
        const previous = this.open;
        this.cancel();
        this.open = open;
        this.concealed = concealed;
        wrapper.style.height = open ? "auto" : "0";
        wrapper.style.overflow = open ? "visible" : "hidden";

        const animated = previous !== undefined && typeof wrapper.animate === "function"
            && !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        const to = animated && open ? content.getBoundingClientRect().height : 0;
        if (!animated || from === to) {
            this.conceal(wrapper);
            return;
        }

        const animation = wrapper.animate([
            { height: `${from}px`, overflow: "hidden" },
            { height: `${to}px`, overflow: "hidden" },
        ], { duration: 300, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
        this.animation = animation;
        animation.onfinish = () => {
            this.cancel();
            this.conceal(wrapper);
        };
    }

    revealed() {
        const { wrapper } = this.read();
        this.cancel();
        this.open = true;
        this.concealed = null;
        if (!wrapper) return;
        wrapper.style.height = "auto";
        wrapper.style.overflow = "visible";
    }

    hostDisconnected() {
        const { wrapper } = this.read();
        this.cancel();
        if (wrapper) this.conceal(wrapper);
        this.open = undefined;
    }

    private conceal(wrapper: HTMLElement) {
        if (this.open === false && this.concealed !== null) wrapper.setAttribute("hidden", this.concealed);
        this.concealed = null;
    }

    private cancel() {
        if (!this.animation) return;
        this.animation.onfinish = null;
        this.animation.cancel();
        this.animation = undefined;
    }
}
