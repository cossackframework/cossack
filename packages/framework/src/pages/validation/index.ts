import { component, html, type TemplateResult } from '@cossackframework/renderer';
import { ActionValidationError, Cossack, createForm, Page, Server, State, Client, type HeadValue } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { Alert, Badge, Button, Field, Form, Input, PasswordInput, Typography } from '@cossackframework/ui';

const signUp = input.object({
    email: input.string({ required: true, email: true, message: 'Please enter a valid email address' }),
    password: input.string({ required: true, minLength: 8, message: 'Password must be at least 8 characters' }),
    username: input.string({ required: true, pattern: /^\w+$/, message: 'Username can only contain letters, numbers, and underscores' }),
    age: input.number({ coerce: true, min: 18, max: 120, message: 'Please enter a valid age (18-120)' }),
    website: input.string({ required: false, url: true, message: 'Please enter a valid URL' }),
    discountCode: input.string({ maxLength: 40 }),
    address: input.object({
        zip: input.string({ pattern: /^\d{4,10}$/, message: 'Please enter a valid ZIP code (4-10 digits)' }),
        country: input.string({ required: true, message: 'Please enter your country' }),
    }),
    tags: input.array(input.string({ required: true }), { minItems: 1, maxItems: 10, message: 'Add at least one tag' }),
});

const CODES = ['SAVE10', 'SAVE20', 'WELCOME', 'VIP50', 'FREESHIP'];

@Page({ transport: 'http' })
export default class ValidationDemo extends Cossack {
    form = createForm(this, signUp, {
        id: 'sign-up', action: this.signUp,
        values: { email: '', password: '', username: '', age: '', website: '', discountCode: '', address: { zip: '', country: '' }, tags: [] },
    });

    @State() newTag = '';

    @Server({ input: signUp })
    async signUp({ password: _password, ...data }: InputOf<typeof signUp>) {
        if (data.discountCode && !CODES.includes(data.discountCode.toUpperCase())) {
            throw new ActionValidationError({ discountCode: 'Invalid discount code' });
        }
        return data;
    }

    head(): HeadValue {
        return { title: 'Validation Demo' };
    }

    @Client()
    addTag() {
        const tag = this.newTag.trim();
        if (!tag) return;
        this.form.setValue('tags', [...this.form.values.tags, tag]);
        this.newTag = '';
    }

    render(): TemplateResult {
        const { form } = this;
        const tags = form.field('tags', { kind: 'text' });
        return html`
            <div class="max-w-150 mx-auto p-8">
                ${component(Typography, { variant: 'h1' }, 'Validation Demo')}
                <p>One schema checks the form in the browser and on the server.</p>

                ${component(Form, { ...form.attributes, class: 'space-y-4' }, html`
                    ${component(Field, { label: 'Email', field: form.field('email'), control: attributes => component(Input, { ...attributes, type: 'email' }) })}
                    ${component(Field, { label: 'Password', field: form.field('password'), control: attributes => component(PasswordInput, { ...attributes, autocomplete: 'new-password' }) })}
                    ${component(Field, { label: 'Username', field: form.field('username'), control: attributes => component(Input, attributes) })}
                    ${component(Field, { label: 'Age', field: form.field('age'), control: attributes => component(Input, { ...attributes, type: 'number' }) })}
                    ${component(Field, { label: 'Website', field: form.field('website'), control: attributes => component(Input, { ...attributes, type: 'url' }) })}
                    ${component(Field, { label: 'Discount code', hint: `Only the server knows the codes: ${CODES.slice(0, 2).join(', ')}, …`, field: form.field('discountCode'), control: attributes => component(Input, attributes) })}

                    <fieldset class="border p-4 rounded space-y-4">
                        <legend class="px-2 font-bold">Address</legend>
                        ${component(Field, { label: 'ZIP', field: form.field('address.zip'), control: attributes => component(Input, attributes) })}
                        ${component(Field, { label: 'Country', field: form.field('address.country'), control: attributes => component(Input, attributes) })}
                    </fieldset>

                    <fieldset class="border p-4 rounded space-y-2">
                        <legend class="px-2 font-bold">Tags</legend>
                        <div class="flex gap-2">
                            ${component(Input, {
                                type: 'text', 'aria-label': 'New tag', placeholder: 'Add a tag', '.value': this.newTag,
                                '@input': (event: Event) => { this.newTag = (event.target as HTMLInputElement).value; },
                            })}
                            ${component(Button, { type: 'button', variant: 'secondary', '@click': () => this.addTag() }, 'Add')}
                        </div>
                        ${form.values.tags.map(tag => component(Badge, { variant: 'secondary' }, html`${tag}
                            ${component(Button, { type: 'button', variant: 'ghost', size: 'icon', 'aria-label': `Remove ${tag}`,
                                '@click': () => tags.set(tags.value.filter(item => item !== tag)) }, '×')}`))}
                        ${tags.error ? html`<p ...=${tags.message} class="text-xs text-destructive">${tags.error}</p>` : null}
                    </fieldset>

                    ${form.error ? component(Alert, { variant: 'destructive' }, form.error) : null}
                    ${component(Button, { type: 'submit', disabled: form.pending }, 'Submit')}
                `)}

                ${form.submitted ? component(Alert, { variant: 'success', class: 'mt-8' }, html`
                    <h3 class="font-semibold">Form submitted successfully!</h3>
                    <pre class="p-4 overflow-x-auto">${JSON.stringify(form.result, null, 2)}</pre>`) : null}
            </div>
        `;
    }
}
