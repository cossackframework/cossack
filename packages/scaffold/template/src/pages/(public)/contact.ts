import { Cossack, createForm, Page, Server, type HeadValue } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { Alert, Button, Field, Form, Input, Textarea } from '@cossackframework/ui';
import { component, html } from '@cossackframework/renderer';

const contact = input.object({
    name: input.string({ required: true, minLength: 2, maxLength: 120, message: () => __('Please enter your name') }),
    email: input.string({ required: true, email: true, maxLength: 254, message: () => __('Please enter a valid email address') }),
    message: input.string({ required: true, minLength: 10, maxLength: 5000, message: () => __('Message must be at least 10 characters') }),
});

@Page({ transport: 'http' })
export default class ContactPage extends Cossack {
    form = createForm(this, contact, {
        id: 'contact', values: { name: '', email: '', message: '' }, action: this.send,
        onSuccess: (_result, form) => form.clear(),
    });

    head(): HeadValue { return { title: 'Contact', description: 'Send a message from the Cossack starter application.' }; }

    // Handles the form in a browser without JavaScript.
    post() { return this.form.post(); }

    @Server({ input: contact })
    async send({ name, email, message }: InputOf<typeof contact>) {
        console.info('contact.submitted', { name, email, message });
    }

    render() {
        const { form } = this;
        return html`
            <section class="mx-auto max-w-xl px-4 py-16">
                <h1 class="text-4xl font-bold">${__('Contact')}</h1>
                <p class="mt-3 text-muted-foreground">${__('This starter form calls a typed server action without navigating away.')}</p>
                ${form.submitted ? component(Alert, { variant: 'success', class: 'mt-6' }, __('Thanks! Your message was received.')) : null}
                ${form.error ? component(Alert, { variant: 'destructive', class: 'mt-6' }, form.error) : null}
                ${component(Form, { ...form.attributes, class: 'mt-8 space-y-5' }, html`
                    ${component(Field, { label: __('Name'), required: true, field: form.field('name'),
                        control: attributes => component(Input, { ...attributes, autocomplete: 'name' }) })}
                    ${component(Field, { label: __('Email'), required: true, field: form.field('email'),
                        control: attributes => component(Input, { ...attributes, type: 'email', autocomplete: 'email' }) })}
                    ${component(Field, { label: __('Message'), required: true, field: form.field('message'),
                        control: attributes => component(Textarea, { ...attributes, rows: 6 }) })}
                    ${component(Button, { type: 'submit', disabled: form.pending }, form.pending ? __('Sending…') : __('Send message'))}
                `)}
            </section>
        `;
    }
}
