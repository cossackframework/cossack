# Forms

`createForm()` checks the values in the browser and on the server, shows the errors, and also works without JavaScript.

```typescript
import { Cossack, createForm, Page, Server } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';
import { html } from '@cossackframework/renderer';

const contact = input.object({
    email: input.string({ required: true, email: true, message: 'Enter a valid email.' }),
    message: input.string({ required: true, maxLength: 2000 }),
});

@Page({ transport: 'http' })
export default class ContactPage extends Cossack {
    form = createForm(this, contact, { values: { email: '', message: '' }, action: this.send });

    @Server({ input: contact })
    async send(data: InputOf<typeof contact>) { await saveContact(data); }

    post() { return this.form.post(); } // without JavaScript

    render() {
        const { form } = this;
        const email = form.field('email');
        const message = form.field('message');
        return html`
            <form ...=${form.attributes}>
                <label ...=${email.label}>Email</label>
                <input type="email" ...=${email.input} />
                ${email.error ? html`<p ...=${email.message}>${email.error}</p>` : ''}
                <label ...=${message.label}>Message</label>
                <textarea ...=${message.input}></textarea>
                ${message.error ? html`<p ...=${message.message}>${message.error}</p>` : ''}
                <button ?disabled=${form.pending}>Send</button>
                ${form.error ? html`<p ...=${form.message}>${form.error}</p>` : ''}
                ${form.submitted ? html`<p role="status">Thank you.</p>` : ''}
            </form>
        `;
    }
}
```

With UI components, `Field` shows the label and the error:

```typescript
component(Field, { label: 'Email', field: form.field('email'),
    control: attributes => component(Input, { ...attributes, type: 'email' }) })
```

- The action must be a method with `@Server({ input })`, or a function that runs in the browser.
- Two forms on a page need different `id` options.
- A number field starts with `''`, and its schema needs `coerce: true`.
- Nested fields: `form.field('address.city')`, `form.field('items.0.name')`. A boolean is a checkbox. Files need `{ kind: 'file' }`.
- Edit form: call `this.form.reset(record)` in `init()`.
- Change a value: `form.setValue(path, value)`. Empty the form: `form.clear()`.
- Error at a field: `throw new ActionValidationError({ email: 'Already in use.' })`. Error for the form: `throw new ClientVisibleError('…')`.
- `post()` runs without `init()`.
- Posts from other sites get 403, unless the page sets `allowCrossSiteForms: true`.

## Your own handler

```typescript
async post() {
    const { valid, data, errors } = await this.c.getFormData(contact);
    if (!valid) return this.c.json({ errors }, 400);
    await saveContact(data);
    flash('success', 'Thanks!'); // read it on the next page with flashed('success')
    return this.c.redirect('/contact');
}
```

- Without a schema, `getFormData()` returns strings and files. `name="address[city]"` gives a nested object.
- The body limit is 8 MiB. Change it with `getFormData(schema, { maxBytes })`.
- `put()`, `patch()` and `delete()` handle the other HTTP methods.

See `docs/forms.md`.
