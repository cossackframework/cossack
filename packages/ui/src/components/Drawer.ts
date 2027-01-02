import { html } from "@cossackframework/renderer";
import { Cossack, Component, Client, createRef, type RefObject } from "@cossackframework/core";
import { DialogController, type DialogControlProps } from "../internal/dialog";

export type DrawerProps = Omit<DialogControlProps, 'title'> & {
    side?: "top" | "bottom" | "left" | "right";
    /** CSS width or height of the panel. */
    size?: string;
    /** Heading and default accessible name. */
    title?: string;
    closeLabel?: string;
    showCloseButton?: boolean;
};

const SIDE_DIM: Record<string, { dim: string; val: string }> = {
    left: { dim: "width", val: "380px" },
    right: { dim: "width", val: "380px" },
    top: { dim: "height", val: "auto" },
    bottom: { dim: "height", val: "auto" },
};

const SIDE_POS: Record<string, string> = {
    left: "top:0;left:0;height:100%",
    right: "top:0;right:0;height:100%",
    top: "top:0;left:0;width:100%",
    bottom: "bottom:0;left:0;width:100%",
};

@Component()
export class Drawer extends Cossack<DrawerProps> {
    dialogRef: RefObject<HTMLDialogElement> = createRef<HTMLDialogElement>();
    private dialog = new DialogController(() => this.props, () => this.requestUpdate());

    render() {
        const { open: _open, defaultOpen: _default, closeOnBackdrop: _backdrop, closeOnEscape: _escape, onOpenChange: _change,
            side = 'right', size, title, closeLabel = 'Close', showCloseButton = true, ...rest } = this.props;
        const dims = SIDE_DIM[side];
        if (!dims) throw new Error('Drawer side must be left, right, top or bottom.');
        const style = `${SIDE_POS[side]};${dims.dim}:${size || dims.val};${dims.dim === 'width' ? 'max-width:90vw' : 'max-height:85vh'};`;
        const attrs = { ...rest, 'aria-label': rest['aria-label'] ?? (rest['aria-labelledby'] ? undefined : title), ...this.dialog.events() };
        return html`<dialog ref=${(element: Element) => { this.dialogRef.value = element as HTMLDialogElement; this.dialog.connect(element as HTMLDialogElement); }}
            closedby=${this.dialog.closedBy()}
            class="cs-drawer" ...=${attrs}>
            <div data-dialog-panel class=${`cs-drawer__panel cs-drawer--${side}`} style=${style}>
                ${side === 'top' || side === 'bottom' ? html`<div aria-hidden="true" class="cs-drawer__handle"><span class="cs-drawer__grip"></span></div>` : null}
                ${title || showCloseButton ? html`<div class="cs-drawer__header">
                    ${title ? html`<h2 class="cs-drawer__title">${title}</h2>` : null}
                    ${showCloseButton ? html`<button type="button" class="cs-drawer__close" aria-label=${closeLabel}
                        @click=${() => this.close()}><span aria-hidden="true">×</span></button>` : null}
                </div>` : null}
                <div class="cs-drawer__body">${this.children}</div>
            </div>
        </dialog>`;
    }
    @Client()
    close() { this.dialog.close(); }
    onCleanup() { this.dialog.disconnect(); this.dialogRef.value = undefined; }
}
