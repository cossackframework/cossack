import { Cossack, createForm, Page, Server, State, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { Button, Card, CardBody, Form } from '@cossackframework/ui';
import { linkButton, notice, pageHeader } from '@cossackframework/ui/blocks';
import { component, html } from '@cossackframework/renderer';
import { recordFields } from '#app/dashboard/record-form';
import { requireNewResource, resourceForm, saveResource, type ResourceForm } from '#app/services/resources';

const recordInput = input.record<Record<string, unknown>>();

@Page({ transport: 'http', middlewares: [requireNewResource] })
export default class NewResourceRowPage extends Cossack {
    form = createForm(this, recordInput, { id: 'record', values: {}, action: this.save });

    @State() record: Omit<ResourceForm, 'values'> | null = null;

    @Server()
    async init() {
        const loaded = (await resourceForm(this.c))!;
        const { values, ...record } = loaded;
        this.record = record;
        this.form.reset(values);
    }

    post() {
        return this.form.post();
    }

    @Server({ input: recordInput })
    async save(values: Record<string, unknown>) {
        await saveResource(this.c, values);
        this.redirect(`/dashboard/${this.c.req.param('resource')}`);
    }

    head(): HeadValue {
        return { title: this.record ? `${__('New')}: ${this.record.view.singular}` : '' };
    }

    render() {
        const { record } = this;
        if (!record) return html`<div class="text-sm text-muted-foreground">${__('Loading…')}</div>`;
        return html`
            <div class="max-w-2xl space-y-6">
                ${pageHeader(`${__('New')}: ${record.view.singular}`)}
                ${this.form.error ? notice(this.form.error, 'error') : null}
                ${component(Card, {}, component(CardBody, {}, component(Form, this.form.attributes, html`
                    <div class="flex flex-col space-y-4">
                        ${recordFields(this.form, record.fields)}
                        <div class="flex items-center gap-2">
                            ${component(Button, { type: 'submit' }, __('Create'))}
                            ${linkButton(__('Cancel'), `/dashboard/${record.view.name}`, 'outline')}
                        </div>
                    </div>`)))}
            </div>`;
    }
}
