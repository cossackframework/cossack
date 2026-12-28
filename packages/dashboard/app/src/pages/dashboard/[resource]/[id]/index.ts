import { Client, Cossack, createForm, Page, Server, State, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { AlertDialog, Button, Card, CardBody, Form } from '@cossackframework/ui';
import { linkButton, notice, pageHeader } from '@cossackframework/ui/blocks';
import { component, html } from '@cossackframework/renderer';
import { recordFields } from '#app/dashboard/record-form';
import { deleteResourceRows, requireResource, resourceForm, saveResource, type ResourceForm } from '#app/services/resources';

const recordInput = input.record<Record<string, unknown>>();

@Page({ transport: 'http', middlewares: [requireResource] })
export default class EditResourceRowPage extends Cossack {
    form = createForm(this, recordInput, { id: 'record', values: {}, action: this.save });

    @State() record: Omit<ResourceForm, 'values'> | null = null;
    @State() missing = false;
    @State() deleting = false;
    @State() error = '';

    @Server()
    async init() {
        const loaded = await resourceForm(this.c, this.c.req.param('id')!);
        if (!loaded) {
            this.missing = true;
            return;
        }
        const { values, ...record } = loaded;
        this.record = record;
        this.form.reset(values);
    }

    post() {
        return this.form.post();
    }

    @Server({ input: recordInput })
    async save(values: Record<string, unknown>) {
        const { title } = await saveResource(this.c, values, this.c.req.param('id')!);
        if (this.record) this.record = { ...this.record, title };
    }

    @Server()
    async remove() {
        this.error = '';
        try { await deleteResourceRows(this.c, [this.c.req.param('id')!]); }
        catch (error) {
            if (!(error instanceof Error && error.name === 'ClientVisibleError')) throw error;
            this.error = error.message;
            return;
        }
        this.redirect(`/dashboard/${this.c.req.param('resource')}`);
    }

    @Client()
    async confirm() {
        this.deleting = false;
        await this.remove();
    }

    head(): HeadValue {
        return { title: this.record?.title ?? '' };
    }

    render() {
        const { record } = this;
        if (this.missing) return notice(__('This row does not exist any more.'), 'error');
        if (!record) return html`<div class="text-sm text-muted-foreground">${__('Loading…')}</div>`;
        const { view } = record;
        return html`
            <div class="max-w-2xl space-y-6">
                ${pageHeader(record.title, { description: view.singular })}
                ${this.form.submitted ? notice(__('Saved.'), 'success') : null}
                ${this.form.error || this.error ? notice(this.form.error || this.error, 'error') : null}
                ${component(Card, {}, component(CardBody, {}, component(Form, this.form.attributes, html`
                    <div class="flex flex-col space-y-4">
                        ${recordFields(this.form, record.fields, !view.can.update)}
                        <div class="flex items-center gap-2">
                            ${view.can.update ? component(Button, { type: 'submit' }, __('Save changes')) : null}
                            ${linkButton(__('Back'), `/dashboard/${view.name}`, 'outline')}
                            ${view.can.delete ? component(Button, { type: 'button', variant: 'ghost', class: 'ml-auto text-destructive', '@click': () => { this.deleting = true; } }, __('Delete')) : null}
                        </div>
                    </div>`)))}
                ${component(AlertDialog, {
                    id: 'delete-row-dialog', open: this.deleting, title: __('Delete?'), description: `${record.title}. ${__('This action cannot be undone.')}`,
                    cancelLabel: __('Cancel'), actionLabel: __('Delete'), actionVariant: 'destructive',
                    onAction: () => this.confirm(), onOpenChange: () => { this.deleting = false; },
                })}
            </div>`;
    }
}
