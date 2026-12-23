# Forms

| Form | Use |
|---|---|
| Public pages, or it must work without JavaScript | `<form method="post">` with a `post()` method |
| No page reload, simple fields | `@Store` with `@Validate` and a `@Server` submit. See `validation.md` |
| No page reload, with typed values, accessible errors or files | `createFormController` |

## Post to the page

```typescript
import { Cossack, Page, State, flash, storeRules, type NestedErrors } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

interface ContactFields { name: string; email: string }

@Page({ transport: 'http' })
export default class ContactForm extends Cossack {
    @State({ flash: true }) success: string | undefined;
    @State({ flash: true }) errors: NestedErrors<ContactFields> | undefined;
    @State({ old: true }) name = '';
    @State({ old: true }) email = '';

    async post() {
        const { data, valid } = await this.c.getFormData<ContactFields>({
            flash: { input: ['name', 'email'] }, // never passwords or tokens
            rules: storeRules<ContactFields>({
                name: { required: true, message: 'Name is required' },
                email: { required: true, email: true, message: 'Enter a valid email' },
            }),
        });
        if (!valid) return this.back();

        await saveContact(data);
        flash('success', 'Thanks! We will be in touch.');
        return this.c.redirect('/contact');
    }

    render() {
        return html`
            ${this.success ? html`<p>${this.success}</p>` : ''}
            <form method="post" novalidate>
                <input name="name" value=${this.name ?? ''} />
                ${this.hasError('name') ? html`<span>${this.getError('name')}</span>` : ''}
                <input name="email" type="email" value=${this.email ?? ''} />
                ${this.hasError('email') ? html`<span>${this.getError('email')}</span>` : ''}
                <button>Send</button>
            </form>
        `;
    }
}
```

- `getFormData` keeps the errors for the next request. It keeps old input only for the fields in `flash.input`. `flash: false` keeps nothing.
- `@State({ flash: true })` and `@State({ old: true })` read them. A string sets another key, such as `old: 'address.street'`.
- `flash(key, value)` and `flashInput(data, { fields })` only write. To read, use `flashed(key)` and `old(key)`.
- For nested fields, write `name="address[city]"` in HTML and `address.city` in code.
- The body limit is 8 MiB. Change it with `maxBytes`.
- `put()`, `patch()` and `delete()` handle the other HTTP methods.
- Posts from other sites get 403, unless the page sets `allowCrossSiteForms: true`.

## Submit without a reload

`preventDefault(this.save)` from the renderer stops the page reload. Without it, `<form @submit>` reloads the page. The `Form` component of the UI package does the same with `submit=${this.save}`.

## Form controller

```typescript
import { createFormController, createFormBindings, input } from '@cossackframework/core';

const form = createFormController(
    input.object({ name: input.string({ required: true }), age: input.number({ coerce: true, min: 18 }) }),
    { name: '', age: '' },
);
const fields = createFormBindings(form, { id: 'profile' });
const unsubscribe = form.subscribe(() => { void owner.requestUpdate(); }); // owner: the component

function renderProfile() {
    const name = fields.field('name');
    return html`
        <form ...=${fields.form(data => owner.save(data))}>
            <label ...=${name.label}>Name</label>
            <input ref=${name.ref} ...=${name.input} />
            <p ...=${name.error}>${name.errorMessage ?? ''}</p>
            <button>Save</button>
        </form>
    `;
}
// In onCleanup(): unsubscribe(); fields.dispose();
```

- Always set `ref`. For other controls, pass `kind`: `checkbox`, `file`, `files` or `select-multiple`.
- An invalid submit focuses the first invalid field. A second submit during the first one is ignored.
- For UI components, use `createUiFormBindings` from `@cossackframework/ui`.
- The server must still validate with `@Server({ input })`.

See `docs/forms.md` and `docs/forms-advanced.md`.
