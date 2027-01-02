import { html, component, type TemplateResult } from "@cossackframework/renderer";
import {
    Cossack,
    Component,
    ClientState,
    Client,
    createRef,
    type RefObject,
} from "@cossackframework/core";
import { ControlledValue } from "../native-attributes";
import { DisclosureController, disclosureStyle, disclosureHidden, disclosureClick, validateDisclosure, restoreDisclosureFocus, type DisclosureProps } from "../internal/disclosure";
import { Icon } from "../icons/Icon";
import { AltArrowDownIcon as altArrowDownIcon } from "@cossackframework/solar-icons/alt-arrow-down";

export type AccordionProps = DisclosureProps & {
    /** Text or a template. Do not put links or buttons in it. */
    summary: string | TemplateResult;
    headingLevel?: 2 | 3 | 4 | 5 | 6;
};

@Component()
export class Accordion extends Cossack<AccordionProps> {
    @ClientState() private internalOpen: boolean = false;
    @ClientState() private userInteracted: boolean = false;

    private initialOpen?: boolean;
    private controlled = new ControlledValue<boolean>();
    private trigger?: HTMLButtonElement;

    contentRef: RefObject<HTMLDivElement> = createRef<HTMLDivElement>();

    wrapperRef: RefObject<HTMLDivElement> = createRef<HTMLDivElement>();
    private disclosure = new DisclosureController(this, () => ({
        open: this.isOpen,
        wrapper: this.wrapperRef.value,
        content: this.contentRef.value,
    }));

    private get isOpen(): boolean {
        this.initialOpen ??= !!this.props.defaultOpen;
        return this.props.open !== undefined ? !!this.props.open
            : this.userInteracted ? this.internalOpen : this.initialOpen;
    }

    render() {
        const { id, summary, headingLevel = 3, triggerProps = {}, panelProps = {}, disabled,
            open: _open, defaultOpen: _default, onOpenChange: _change, ...rest } = this.props;
        validateDisclosure(id, summary);
        if (![2,3,4,5,6].includes(headingLevel)) throw new Error('headingLevel must be from 2 through 6.');
        const open = this.isOpen;
        restoreDisclosureFocus(open, this.wrapperRef.value, this.trigger);

        return html`
            <div id=${id} class=${`cs-accordion ${open ? 'cs-accordion--open' : ''}`} ...=${rest}>
                <div role="heading" aria-level=${headingLevel}>
                <button
                    ref=${(element: Element) => { this.trigger = element as HTMLButtonElement; }}
                    id=${`${id}-trigger`} type="button" ?disabled=${disabled} aria-controls=${`${id}-panel`}
                    class="cs-accordion__summary"
                    aria-expanded=${open ? "true" : "false"}
                    ...=${{ ...triggerProps, '@click': disclosureClick(triggerProps['@click'], () => this.toggle()) }}
                >
                    <span class="cs-accordion__label">${summary}</span>
                    <span aria-hidden="true" class="cs-accordion__chevron">
                        ${component(Icon, { entry: altArrowDownIcon, size: 16 })}
                    </span>
                </button>
                </div>
                <div
                    id=${`${id}-panel`} ...=${panelProps}
                    class="cs-accordion__content-wrapper"
                    ref=${this.wrapperRef}
                    style=${disclosureStyle(open)}
                    hidden=${disclosureHidden(open, disabled)}
                    @beforematch=${() => this.revealed()}
                >
                    <div ref=${this.contentRef} class="cs-accordion__content">
                        ${this.children}
                    </div>
                </div>
            </div>
        `;
    }

    @Client()
    toggle() {
        if (this.props.disabled || this.trigger?.matches(':disabled')) return;
        this.propose(!this.controlled.base(this.props, this.isOpen));
    }

    @Client()
    private revealed() {
        if (this.controlled.base(this.props, this.isOpen)) return;
        this.disclosure.revealed();
        this.propose(true);
    }

    @Client()
    private propose(open: boolean) {
        if (this.props.open !== undefined) {
            this.props.onOpenChange?.(this.controlled.emit(this.props, open));
            return;
        }
        this.userInteracted = true;
        this.internalOpen = open;
        this.props.onOpenChange?.(this.controlled.emit(this.props, open));
    }

    onMount() {
        this.disclosure.hostUpdated();
    }

    onCleanup() {
        this.disclosure.hostDisconnected();
        this.trigger = undefined; this.wrapperRef.value = undefined; this.contentRef.value = undefined;
    }
}
