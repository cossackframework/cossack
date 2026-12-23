---
title: "Forms Handling"
description: "Create forms, handle submissions, and show validation errors in Cossack."
---

# Forms Handling

A form can post to the page the standard way (`method="post"` and a `post()` method), or call a `@Server()` method without a page reload. For nested or array fields with live validation, see [Advanced Forms](/docs/forms-advanced.md).

## Post to the page

This page validates the fields on the server, redirects back, and shows the errors and the old input:

```typescript
import { Cossack, Page, State, storeRules, flash, type NestedErrors } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

interface ContactFormFields {
  name: string;
  email: string;
}

@Page({ transport: 'http' })
export default class ContactForm extends Cossack {
  // Filled from flash data on the next page load.
  @State({ flash: true }) success: string | undefined;
  @State({ flash: true }) errors: NestedErrors<ContactFormFields> | undefined;

  // Filled from the old input.
  @State({ old: true }) name: string = '';
  @State({ old: true }) email: string = '';

  async post() {
    const { data, valid } = await this.c.getFormData<ContactFormFields>({
      flash: { input: ['name', 'email'] },
      rules: storeRules<ContactFormFields>({
        name: { required: true, message: 'Name is required' },
        email: { required: true, email: true, message: 'Email is required' },
      }),
    });

    if (!valid) return this.back();

    console.log('Validated form data:', data.name, data.email);
    flash('success', 'Form submitted successfully!');
    return this.c.redirect('/forms');
  }

  render() {
    return html`
      ${this.success ? html`<p>${this.success}</p>` : ''}
      <form method="post" novalidate>
        <label for="name">Name:</label>
        <input type="text" id="name" name="name" value="${this.name ?? ''}" />
        ${this.hasError('name') ? html`<span>${this.getError('name')}</span>` : ''}

        <label for="email">Email:</label>
        <input type="email" id="email" name="email" value="${this.email ?? ''}" />
        ${this.hasError('email') ? html`<span>${this.getError('email')}</span>` : ''}

        <button type="submit">Submit</button>
      </form>
    `;
  }
}
```

Without validation, read the body with `await this.c.req.formData()`.

## Server-Side Validation

`this.c.getFormData({ rules })` returns `{ data, errors, valid }` and does not throw for invalid fields. Without `rules`, it returns the parsed data.

- Form values are strings or files. The type parameter does not convert them. To get a number, add a coercion: `age: { coerce: 'number', min: 18 }`. See [Coercion](/docs/validation.md#coercion).
- The body limit is 8 MiB, files included. A larger body gets status 413. Pass `maxBytes` to change the limit. The server holds the whole body in memory.

The `flash` option decides what the next page can read:

| `flash` value | Old input | Validation errors |
| --- | --- | --- |
| omitted or `true` | None | Kept |
| `false` | None | None |
| `{ input: ['name', 'address.city'] }` | The named fields | Kept |
| `{ input: ['name'], errors: false }` | The named fields | None |

Do not list passwords, tokens or other secrets in `input`. The flash cookie is signed but readable. Common credential names are always left out. Name single values such as `address.city` or `contacts.0.label`, not whole objects. Files are left out.

To read the values yourself, for example to combine them in `init()`, use `flashed('success')` and `old('name')`. See [Session & Flash](/docs/session.md#flash-and-old-input).

### Nested fields

Use square brackets in the `name` and dot paths in the code:

```typescript
html`
  <input type="text" name="address[city]" value="${this.address?.city ?? ''}" />
  ${this.hasError('address.city') ? html`<span>${this.getError('address.city')}</span>` : ''}
`
```

The rules have the same shape as the data: `address: { city: { required: true, message: 'City is required' } }`. See [bracket names](/docs/http.md#nested-form-data-php-style-brackets) for arrays.

## The `Form` component

The `Form` component of Cossack UI wraps `<form>`. Pass a `@Server()` method as `submit` to submit without a page reload. `bind()` connects an input to a state field, and accepts dot paths.

```typescript
import { Cossack, Page, Server, State, Store } from '@cossackframework/core';
import { html, bind } from '@cossackframework/renderer';
import { Button, Form, Input } from '@cossackframework/ui';

interface Address { street: string; city: string }

@Page({ transport: 'http' })
export default class ContactForm extends Cossack {
  @State() name = 'Guest';
  @Store() address: Address = { street: '', city: '' };

  @Server()
  handleSubmit() {
    console.log(`Submitted: ${this.name}, ${this.address.street}`);
  }

  render() {
    return html`
      <${Form} submit=${this.handleSubmit}>
        <${Input} name="name" .value=${bind(this, 'name')} />
        <${Input} name="street" .value=${bind(this, 'address.street')} />
        <${Button} type="submit">Submit</${Button}>
      </${Form}>
    `;
  }
}
```

| Prop | Description |
|---|---|
| `submit` | The submit handler. It prevents the page reload. Omit it for a `method="post"` form |
| `bindings` | Bindings from `createFormBindings()` or `createUiFormBindings()` ([Advanced Forms](/docs/forms-advanced.md)). Do not combine it with `submit` |
| `novalidate` | Turns off the validation of the browser. Default: `true` with `submit` or `bindings`, otherwise `false` |
| other props | Go to the native `<form>` |

`Form` throws if you pass `@submit` together with `submit` or `bindings`, or `@reset` together with `bindings`.

Without the component, write `<form @submit="${preventDefault(this.handleSubmit)}">`. `preventDefault` comes from `@cossackframework/renderer` and also adds `novalidate`. To keep the validation of the browser, pass `{ novalidate: false }` as the second argument.

## Forms from other sites

If another site posts a form to a page, the server answers 403 with `COSSACK_CROSS_SITE_REQUEST` and `post()` does not run. The check uses the `Sec-Fetch-Site` header, and `Origin` when that header is missing or says `same-site`. Behind a proxy that ends HTTPS, the proxy must send `X-Forwarded-Proto: https`.

A JSON request from another site needs a CORS preflight, which [`CORS_ORIGINS`](./config.md#cors) decides.

If another site must post to the page, for example an OAuth callback with `response_mode=form_post`, set `@Page({ transport: 'http', allowCrossSiteForms: true })`.
