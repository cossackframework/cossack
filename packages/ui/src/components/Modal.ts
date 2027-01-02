import { html } from "@cossackframework/renderer";
import { Cossack, Component, createRef, type RefObject } from "@cossackframework/core";
import { DialogController, type DialogControlProps } from "../internal/dialog";

export type ModalProps = DialogControlProps & {
    /** Class for the maximum width of the panel, for example `max-w-2xl`. Default: 32rem. */
    size?: string;
};

/** Needs aria-label or aria-labelledby. */
@Component()
export class Modal extends Cossack<ModalProps> {
    dialogRef: RefObject<HTMLDialogElement> = createRef<HTMLDialogElement>();
    private dialog = new DialogController(() => this.props, () => this.requestUpdate(), { nativeLightDismiss: true });

    render() {
        const { open: _open, defaultOpen: _default, closeOnBackdrop: _backdrop, closeOnEscape: _escape, onOpenChange: _change, size = '', ...rest } = this.props;
        return html`<dialog ref=${(element: Element) => { this.dialogRef.value = element as HTMLDialogElement; this.dialog.connect(element as HTMLDialogElement); }}
            closedby=${this.dialog.closedBy()}
            class="cs-modal" ...=${{ ...rest, ...this.dialog.events() }}>
            <div data-dialog-panel class=${`cs-modal__panel ${size}`}>${this.children}</div>
        </dialog>`;
    }
    onCleanup() { this.dialog.disconnect(); this.dialogRef.value = undefined; }
}
