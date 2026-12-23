import type { GlobalAttributes } from '../native-attributes';
import { html, component, type TemplateResult } from "@cossackframework/renderer";
import { Cossack, Component, Client, ClientState, createRef, type RefObject } from "@cossackframework/core";
import { Button } from "./Button";

export type CopyFieldProps = GlobalAttributes<HTMLDivElement> & {
    /** Text to copy. */
    value: string;
    /** Accessible name of the field. */
    label: string;
    /** Button text. Default: "Copy". */
    copyLabel?: string;
    /** Button text after a copy. Default: "Copied." */
    copiedLabel?: string;
    /** Shown when the browser refuses to copy. Default: "Copy it from the box." */
    copyFailedLabel?: string;
    /** Uses a monospace font. Default: true. */
    mono?: boolean;
    /** Visible lines. Default: the lines of the value. */
    rows?: number;
    /** Called after a copy. */
    onCopy?: (value: string) => unknown;
};

/** A read-only value with a Copy button. When the browser refuses to copy, it selects the text. */
@Component()
export class CopyField extends Cossack {
    declare props: CopyFieldProps;
    @ClientState() private copied: 'yes' | 'no' | '' = '';
    /** VoiceOver skips a repeated message, so a repeat gets a no-break space. */
    @ClientState() private announced = '';
    private copiedValue = '';
    private lastMessage = '';
    private clearTimer: ReturnType<typeof setTimeout> | undefined;
    private field: RefObject<HTMLInputElement | HTMLTextAreaElement> = createRef();

    @Client()
    async copy() {
        const value = this.props.value;
        let ok = true;
        try { await navigator.clipboard.writeText(value); }
        catch { ok = false; }
        this.report(ok, value);
        if (ok) await this.props.onCopy?.(value);
        else {
            this.field.value?.focus();
            this.field.value?.select();
        }
    }

    @Client()
    private report(ok: boolean, value: string) {
        const { copiedLabel = 'Copied.', copyFailedLabel = 'Copy it from the box.' } = this.props;
        clearTimeout(this.clearTimer);
        const text = ok ? copiedLabel : copyFailedLabel;
        const message = text === this.lastMessage ? `${text}\u00A0` : text;
        this.lastMessage = message;
        this.copied = ok ? 'yes' : 'no';
        this.copiedValue = value;
        this.announced = message;
        if (ok) this.clearTimer = setTimeout(() => { this.copied = ''; this.announced = ''; }, 2000);
    }

    onCleanup() {
        clearTimeout(this.clearTimer);
    }

    render() {
        const { value, label, copyLabel = 'Copy', copiedLabel: _copied, copyFailedLabel: _failed, mono = true, rows, onCopy: _onCopy, ...rest } = this.props;
        if (typeof value !== 'string') throw new Error('CopyField requires a string value.');
        if (typeof label !== 'string' || !label.trim()) throw new Error('CopyField requires a label.');
        const state = this.copiedValue === value ? this.copied : '';
        const message = state ? this.announced : '';
        const lines = rows ?? value.split('\n').length;
        const fieldClass = `cs-copy-field__value w-full min-w-0 rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground ${mono ? 'font-mono text-xs' : ''}`;
        const field = lines > 1
            ? html`<textarea ref=${this.field} readonly rows=${lines} class=${`${fieldClass} resize-y`} aria-label=${label} .value=${value}></textarea>`
            : html`<input ref=${this.field} readonly class=${fieldClass} aria-label=${label} .value=${value}>`;
        return html`<div class="cs-copy-field space-y-1" ...=${rest}>
            <div class="flex items-start gap-2">${field}
                ${component(Button, { type: 'button', size: 'sm', variant: 'outline', '@click': () => this.copy() }, copyLabel)}</div>
            <p role="status" data-copy-state=${state} class=${`min-h-4 text-xs ${state === 'no' ? 'text-destructive' : 'text-muted-foreground'}`}>${message}</p>
        </div>`;
    }
}

export type SecretNoticeProps = Omit<CopyFieldProps, 'label' | 'title'> & {
    /** Accessible name of the field. */
    label: string;
    /** Heading above the message. */
    title?: string | TemplateResult;
    /** Default: "Copy it now. You will not see it again." */
    message?: string | TemplateResult;
    /** Text under the field. */
    note?: string | TemplateResult;
    /** Adds a Done button. The caller hides the notice. */
    onDone?: () => unknown;
    /** Default: "Done". */
    doneLabel?: string;
};

/** Shows a secret one time, such as an API key. Hide it in `onDone`. */
@Component()
export class SecretNotice extends Cossack {
    declare props: SecretNoticeProps;

    render() {
        const { title, message = 'Copy it now. You will not see it again.', note, onDone, doneLabel = 'Done', id, class: className, style, ...field } = this.props;
        return html`<div class="cs-secret-notice space-y-2 rounded-md border border-success/40 bg-success/5 p-3" ...=${{ id, class: className, style }} role="group" aria-label=${field.label}>
            ${title ? html`<p class="cs-secret-notice__title text-sm font-semibold text-foreground">${title}</p>` : null}
            <p class="text-sm ${title ? 'text-muted-foreground' : 'font-medium text-foreground'}">${message}</p>
            ${component(CopyField, field as CopyFieldProps)}
            ${note ? html`<p class="cs-secret-notice__note text-xs text-muted-foreground">${note}</p>` : null}
            ${onDone ? html`<div class="flex justify-end">${component(Button, { type: 'button', size: 'sm', '@click': () => onDone() }, doneLabel)}</div>` : null}
        </div>`;
    }
}
