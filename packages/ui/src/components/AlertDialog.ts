import { html } from '@cossackframework/renderer';
import { Cossack, Component, Client, createRef, type RefObject } from '@cossackframework/core';
import { DialogController, type DialogControlProps } from '../internal/dialog';
import type { ControlEvent } from '../native-attributes';

export type AlertDialogProps = Omit<DialogControlProps, 'id' | 'title' | 'aria-label' | 'aria-labelledby' | 'aria-describedby' | 'closeOnBackdrop'> & {
    /** Unique on the page. */
    id: string;
    title: string;
    description?: string;
    cancelLabel?: string;
    actionLabel?: string;
    actionVariant?: 'primary' | 'destructive';
    /** Disables the confirm button, such as while the action runs. */
    actionDisabled?: boolean;
    /** The dialog stays open. Close it when your work is done. */
    onAction?: (event: ControlEvent<HTMLButtonElement, PointerEvent>) => unknown;
};

@Component()
export class AlertDialog extends Cossack<AlertDialogProps> {
    dialogRef: RefObject<HTMLDialogElement> = createRef<HTMLDialogElement>();
    private dialog = new DialogController(() => ({ ...this.props, closeOnBackdrop: false }), () => this.requestUpdate());

    render() {
        const { id, title, description, cancelLabel = 'Cancel', actionLabel = 'Confirm', actionVariant = 'destructive',
            actionDisabled = false, onAction, open: _open, defaultOpen: _default, closeOnEscape: _escape, onOpenChange: _change, ...rest } = this.props;
        if (typeof id !== 'string' || !id || /\s/.test(id)) throw new Error('AlertDialog requires a nonempty, whitespace-free id.');
        for (const [name, value] of [['title', title], ['cancelLabel', cancelLabel], ['actionLabel', actionLabel]]) {
            if (typeof value !== 'string' || !value.trim()) throw new Error(`AlertDialog requires a nonempty ${name}.`);
        }
        if (description !== undefined && typeof description !== 'string') throw new Error('AlertDialog description must be text.');
        if (!['primary', 'destructive'].includes(actionVariant)) throw new Error('AlertDialog actionVariant must be primary or destructive.');
        return html`<dialog
            ref=${(element: Element) => { this.dialogRef.value = element as HTMLDialogElement; this.dialog.connect(element as HTMLDialogElement); }}
            id=${id} role="alertdialog" closedby=${this.dialog.closedBy()} aria-labelledby=${`${id}-title`}
            aria-describedby=${description ? `${id}-description` : undefined}
            class="cs-alert-dialog"
            ...=${{ ...rest, ...this.dialog.events() }}>
            <div data-dialog-panel class="cs-alert-dialog__panel">
                <h2 id=${`${id}-title`} class="cs-alert-dialog__title">${title}</h2>
                ${description ? html`<p id=${`${id}-description`} class="cs-alert-dialog__description">${description}</p>` : null}
                <div class="cs-alert-dialog__footer">
                    <button type="button" autofocus class="cs-alert-dialog__cancel"
                        @click=${() => this.dialog.close()}>${cancelLabel}</button>
                    <button type="button" class=${`cs-alert-dialog__action cs-alert-dialog__action--${actionVariant}`} ?disabled=${actionDisabled}
                        @click=${(event: ControlEvent<HTMLButtonElement, PointerEvent>) => { if (!this.props.actionDisabled) onAction?.(event); }}>${actionLabel}</button>
                </div>
            </div>
        </dialog>`;
    }
    @Client() close() { this.dialog.close(); }
    onCleanup() { this.dialog.disconnect(); this.dialogRef.value = undefined; }
}
