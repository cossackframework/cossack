---
title: "Forms"
description: "Create forms with checked input, field errors and a server method."
---

# Forms

`createForm()` connects a form to a schema and a server method. It checks the values in the browser and on the server, shows the errors, and also works without JavaScript.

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
  async send({ email, message }: InputOf<typeof contact>) {
    await saveMessage(email, message);
  }

  // For a browser without JavaScript.
  post() { return this.form.post(); }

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

The schema can come from [`input`](./validation.md#input-builders) or from another [Standard Schema](https://standardschema.dev) library, such as Zod or Valibot. The action must be a server method with `@Server({ input })`, or a function that runs in the browser.

## With UI components

`Field` of Cossack UI takes a field of the form. It shows the label and the error, and gives the attributes for the control:

```typescript
import { Button, Field, Form, Input, PasswordInput } from '@cossackframework/ui';

component(Form, this.form.attributes, html`
  ${component(Field, {
    label: 'Email',
    field: this.form.field('email'),
    control: attributes => component(Input, { ...attributes, type: 'email' }),
  })}
  ${component(Button, { type: 'submit' }, 'Save')}
`)
```

`Input`, `PasswordInput`, `Textarea`, `NativeSelect`, `Checkbox` and `Switch` accept these attributes. For a control without a native input, use `field.value` and `field.set(value)`.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `values` | required | The values at the start. Text inputs hold strings, so a number field starts with `''`. |
| `action` | required | A `@Server({ input })` method, or a function that gets the parsed data |
| `id` | `form` | The HTML ID. Set it if a page has two forms. |
| `validateOn` | `blur` | When a field is checked first: `input`, `blur` or `submit`. After an error, it is checked on each input. |
| `onSuccess(result, form)` | | Runs in the browser after the action |
| `keep` | `true` | `false` does not show the typed values again after a post without JavaScript |
| `maxBytes` | 8 MiB | The largest body of `form.post()`, files included |

## The form

| Member | Meaning |
| --- | --- |
| `values`, `errors` | The current values, and the messages by path. Both are copies. |
| `error` | The message for the whole form |
| `pending`, `submitted`, `dirty` | The action runs. The last submit worked. A value changed. |
| `result` | What the action returned |
| `attributes`, `message` | Attributes for the `<form>`, and for the element that shows `error` |
| `field(path, options)` | One field |
| `setValue(path, value)`, `setError(path, message)`, `clearErrors()` | Change the form. The path `_` is the whole form. |
| `reset(values?)` | Go back to the saved values, or set new ones |
| `clear()` | Go back to the `values` of `createForm()` |
| `validate()`, `submit()` | Check, or check and run the action. `submit()` returns the status `submitted`, `invalid`, `failed` or `busy`. |
| `post()` | Answer a form post without JavaScript |

A field has `value`, `error`, `touched`, `dirty` and `set(value)`, and the attributes `input`, `label` and `message`.

## Edit a record

Fill the form in `init()` with `reset()`. Fields that the form does not have are left out, so they do not reach the browser.

```typescript
async init() {
  this.form.reset(await loadProfile(this.user!.id));
}
```

## Nested fields and lists

Write the path with dots:

```typescript
this.form.field('address.city');
this.form.field('items.0.name');
this.form.setValue('items', [...this.form.values.items, { name: '' }]);
```

| Value or option | Control |
| --- | --- |
| A boolean | A checkbox |
| A list | `<select multiple>` |
| A list with `{ option: 'news' }` | One checkbox of a group |
| A string with `{ option: 'small' }` | One radio button |
| `{ kind: 'file' }`, `{ kind: 'files' }` | A file input. Start with `undefined` or `[]`. |

`{ id }` replaces the HTML ID, and `{ describedBy }` adds the ID of a help text. A page that sends files needs the HTTP transport.

## Errors from the server

To show an error at a field, throw `ActionValidationError` with the path:

```typescript
if (await emailTaken(email)) throw new ActionValidationError({ email: 'This email is already in use.' });
```

`ClientVisibleError` shows its message as `form.error`. For any other error, the user sees a general message.

## Without JavaScript

If the browser posts the form itself, `form.post()` runs the same checks and the same method. After that it redirects to the page, which shows the errors and the typed values, or `form.submitted`. If the method redirects or returns a `Response`, that is the answer.

- `init()` does not run before `post()`. Read what you need from `this.c`.
- Files, passwords and other fields with a secret name are not kept. Values above 1.5 KB are not kept.
- This needs `APP_SECRET`, because the values are in a signed cookie. The user can read it.
- `post()` works on pages with the HTTP transport.

## Your own handler

You can also handle a post yourself. `getFormData(schema)` returns `{ valid, data, errors }`:

```typescript
async post() {
  const { valid, data, errors } = await this.c.getFormData(contact);
  if (!valid) return this.c.json({ errors }, 400);
  await saveMessage(data.email, data.message);
  return this.c.redirect('/thanks');
}
```

Without a schema, it returns the values. They are strings and files. A name such as `address[city]` gives a nested object. See [bracket names](./http.md#nested-form-data-php-style-brackets). To keep errors or values for the next page, see [flash data](./session.md#flash-and-old-input).

A larger body than 8 MiB gets status 413. To change the limit, pass `{ maxBytes }` as the second argument.

## Forms from other sites

If another site posts a form to a page, the server answers 403 with `COSSACK_CROSS_SITE_REQUEST` and `post()` does not run. The check uses the `Sec-Fetch-Site` header, and `Origin` when that header is missing or says `same-site`. Behind a proxy that ends HTTPS, the proxy must send `X-Forwarded-Proto: https`.

A JSON request from another site needs a CORS preflight, which [`CORS_ORIGINS`](./config.md#cors) decides.

If another site must post to the page, for example an OAuth callback with `response_mode=form_post`, set `@Page({ transport: 'http', allowCrossSiteForms: true })`.
