import type { FormState } from '@cossackframework/core';
import type { InputSchema } from '@cossackframework/core/input';
import { component, html, type TemplateResult } from '@cossackframework/renderer';
import { Checkbox, Combobox, Field, Input, NativeSelect, Textarea } from '@cossackframework/ui';
import type { ResourceFieldView } from '../services/resources';

export type RecordForm = FormState<InputSchema<Record<string, unknown>>, unknown>;

/** A longer list gets a control with a search. */
const NATIVE_CHOICES = 25;
const INPUTS = { text: 'text', email: 'email', url: 'url', number: 'text', date: 'date', datetime: 'datetime-local' } as const;

function control(form: RecordForm, view: ResourceFieldView, disabled: boolean): TemplateResult {
    const field = form.field(view.key), value = String(field.value ?? '');
    if (view.type === 'boolean') {
        return html`<div class="space-y-1.5">
            ${component(Checkbox, { ...form.field(view.key, { kind: 'checkbox' }).input, disabled }, view.label)}
            ${view.hint ? html`<p class="text-xs text-muted-foreground">${view.hint}</p>` : null}
            ${field.error ? html`<p id=${field.message.id} class="text-xs text-destructive">${field.error}</p>` : null}
        </div>`;
    }
    const options = view.options ?? [];
    const hint = view.hint ?? (view.type === 'datetime' ? __('The time is in UTC.') : undefined);
    return component(Field, {
        label: view.label, field, required: view.required === true, ...(hint ? { hint } : {}),
        control: attributes => {
            if (view.type === 'textarea' || view.type === 'json') return component(Textarea, { ...attributes, rows: 6, disabled, ...(view.type === 'json' ? { class: 'font-mono text-xs', spellcheck: 'false' as const } : {}) });
            if (view.type !== 'select' && view.type !== 'relation') {
                return component(Input, { ...attributes, type: INPUTS[view.type as keyof typeof INPUTS], disabled, maxlength: view.maxLength, ...(view.type === 'number' ? { inputmode: view.whole ? 'numeric' as const : 'decimal' as const } : {}) });
            }
            if (options.length > NATIVE_CHOICES && !disabled) {
                return component(Combobox, { id: attributes.id, name: field.name, options, value, required: view.required === true, placeholder: __('Type to search…'), emptyLabel: __('Nothing matches.'),
                    'aria-describedby': attributes['aria-describedby'], 'aria-invalid': attributes['aria-invalid'], onValueChange: (next: string) => field.set(next) });
            }
            const { '.value': _value, '@input': change, ...rest } = attributes as typeof attributes & { '.value'?: string; '@input'?: (event: Event) => void };
            return component(NativeSelect, { ...rest, disabled, '@change': change }, html`
                ${view.required && value ? null : html`<option value="" ?selected=${!value}>${view.required ? __('Choose…') : __('None')}</option>`}
                ${options.map(option => html`<option value=${option.value} ?selected=${option.value === value}>${option.label}</option>`)}`);
        },
    });
}

export function recordFields(form: RecordForm, views: readonly ResourceFieldView[], disabled = false): TemplateResult {
    return html`${views.map(view => html`<div data-field=${view.key}>${control(form, view, disabled || view.readOnly === true)}</div>`)}`;
}
