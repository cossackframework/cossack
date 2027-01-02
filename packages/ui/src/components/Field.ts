import { html } from '@cossackframework/renderer';
import { Cossack, Component, type FormField } from '@cossackframework/core';
import type { GlobalAttributes } from '../native-attributes';

/** Put these on the input itself, not on a wrapper. */
export type FieldControlAttributes = Readonly<{
    id: string;
    required: boolean;
    'aria-describedby': string | undefined;
    'aria-invalid': 'true' | undefined;
}>;
/** With `field`, also the name, the value and the listeners. */
export type FieldAttributes = FieldControlAttributes & Partial<Omit<FormField['input'], keyof FieldControlAttributes>>;
export type FieldProps = GlobalAttributes<HTMLDivElement> & ({
    /** Unique ID of the control. */
    for: string;
    field?: undefined;
} | {
    /** A field of `createForm()`. It gives the ID, the value and the error. */
    field: Pick<FormField, 'id' | 'error' | 'input'>;
    for?: string;
}) & {
    /** Visible label. */
    label: string;
    hint?: string;
    error?: string;
    required?: boolean;
    /** Renders the control. Spread the attributes on it. */
    control: (attributes: FieldAttributes) => unknown;
};

@Component()
export class Field extends Cossack<FieldProps> {
    render() {
        const { label, hint, field, error = field?.error, for: htmlFor = field?.id, required = false, control, ...rest } = this.props;
        if (typeof htmlFor !== 'string' || !htmlFor || /\s/.test(htmlFor)) throw new Error('Field requires `field`, or a nonempty control ID without whitespace in `for`.');
        if (typeof label !== 'string' || !label.trim()) throw new Error('Field requires a nonempty label.');
        if (typeof control !== 'function') throw new Error('Field requires a control callback; move control children into that callback.');
        if (this.children != null && this.children !== false && this.children !== '') throw new Error('Field renders its control callback; separate children are not supported.');
        for (const [name, value] of [['hint', hint], ['error', error]] as const) {
            if (value !== undefined && typeof value !== 'string') throw new Error(`Field ${name} must be a string when supplied.`);
        }
        if (typeof required !== 'boolean') throw new Error('Field required must be boolean.');
        const hasHint = !!hint?.trim(), hasError = !!error?.trim();
        const hintId = `${htmlFor}-hint`, errorId = `${htmlFor}-error`;
        const description = [hasHint ? hintId : '', hasError ? errorId : ''].filter(Boolean).join(' ') || undefined;
        const content = control({ ...field?.input, id: htmlFor, required, 'aria-describedby': description, 'aria-invalid': hasError ? 'true' : undefined });
        return html`<div class="cs-field" ...=${rest}>
            <label class="cs-field__label" for=${htmlFor}>
                ${label}${required ? html`<span aria-hidden="true" class="cs-field__required">*</span>` : null}
            </label>
            ${content}
            ${hasHint ? html`<span id=${hintId} class="cs-field__hint">${hint}</span>` : null}
            ${hasError ? html`<span id=${errorId} class="cs-field__error">${error}</span>` : null}
        </div>`;
    }
}
