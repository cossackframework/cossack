---
title: "Advanced Forms Handling"
description: "Build forms with nested fields, arrays, and validation rules in Cossack."
---

# Advanced Forms Handling

There are two ways to build a form with nested fields, arrays and live validation:

- `createFormController()` keeps the form state in its own object, checked by an `InputSchema`. It is independent of the DOM and of a page.
- `@Store()` with `@Validate()` keeps the form state in the component.

## Form controller

```typescript
import { createFormController, input } from '@cossackframework/core';

const profileSchema = input.object({
  name: input.string({ required: true }),
  address: input.object({
    city: input.string({ required: true }),
    age: input.number({ coerce: true, min: 18 }),
  }),
  enabled: input.boolean({ coerce: true }),
  attachment: input.file().optional(),
  items: input.array(input.object({ name: input.string({ required: true }) })),
});

const profileForm = createFormController(profileSchema, {
  name: 'Ada',
  address: { city: 'London', age: '17' },
  enabled: 'on',
  attachment: undefined,
  items: [{ name: 'One' }],
});

profileForm.setFieldValue('address.age', '42');
const result = await profileForm.submit(async data => saveProfile(data));
if (result.status === 'submitted') console.log('Profile saved.');
```

The controller holds raw values, such as the string from a number input. The schema converts them, so the submit handler receives the parsed types.

| Member | Description |
| :--- | :--- |
| `values`, `initialValues`, `errors`, `formError`, `touched` | The current state |
| `isDirty`, `isSubmitting`, `isSubmitted` | Flags |
| `getField(path)` | `{ value, error, touched, dirty }` |
| `getFieldValue(path)`, `fieldError(path)` | One value or one error |
| `setFieldValue(path, value)`, `setValues(values)`, `markTouched(path)` | Change the state |
| `setFieldError(path, message)`, `setFormError(message)`, `clearErrors(path?)` | Change the errors |
| `applyServerError(error)` | Copies the field errors of an `ActionValidationError` or `RpcError`. Returns `false` if there are none |
| `validate()` | `{ valid, stale, data }`. `data` is there only when valid |
| `submit(handler)` | Validates, then calls the handler. Copies the validation errors that the handler throws |
| `reset(initialValues?)` | Restores the initial values, or sets new ones |
| `subscribe(listener)` | Calls the listener after each change. Returns a function that stops it |

A path uses dots and indexes, such as `items.0.name`. A write to an array can change an item or append one at the end.

`submit()` returns one of these statuses:

| Status | Meaning |
| :--- | :--- |
| `submitted` | The handler finished. `result` holds its return value |
| `invalid` | Validation failed |
| `busy` | Another submit is running |
| `stale` | The values changed during the submit. The handler may already have saved the old values |

### Accessible native controls

`createFormBindings()` connects the controller to labels, inputs, errors and keyboard submit. Create it once per component, with a unique HTML ID.

```typescript
import { createFormBindings } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

const fields = createFormBindings(profileForm, { id: 'profile' });
const unsubscribe = profileForm.subscribe(() => { void owner.requestUpdate(); });

function renderProfile() {
  const name = fields.field('name', { descriptionId: 'profile-name-help' });
  return html`
    <form ...=${fields.form(data => saveProfile(data))}>
      <label ...=${name.label}>Name</label>
      <input ref=${name.ref} ...=${name.input} />
      <p id="profile-name-help">Use your preferred name.</p>
      <p ...=${name.error}>${name.errorMessage ?? ''}</p>
      <p id=${fields.summary.id} role="alert" tabindex="-1">${fields.summary.message ?? ''}</p>
      <button type="submit">Save</button>
      <button type="reset">Reset</button>
    </form>
  `;
}

// When the component is removed:
unsubscribe();
fields.dispose();
```

`owner` is the component that renders the form.

`fields.field(path, options)` accepts:

- `kind`: `text` (default), `checkbox`, `file`, `files` or `select-multiple`
- `id` and `name`: replace the generated values. The default name of `items.0.name` is `items[0][name]`
- `descriptionId`: the ID of a help text for `aria-describedby`

Always pass `ref=${field.ref}`, because a reset clears a control only when the bindings know it. A browser cannot show a file from the initial values, so start file fields empty.

`fields.form(handler, options)` prevents the page reload and validates first. After an invalid submit it focuses the first invalid control. `focusInvalid: false` turns this off, and `onResult` receives the submit result.

If the handler passes files to a `@Server()` method, the page must use the HTTP transport.

### UI package adapter

`createUiFormBindings()` from `@cossackframework/ui` does the same for UI components. Its fields add `inputProps` for `Input` and `checkboxProps` for `Checkbox`. Pass `bindings.form(handler)` as the `bindings` prop of `Form`, without `submit`.

## Forms in a `@Store()`

Put all fields in one store and add rules with the same shape. See [Validation](./validation.md) for the rules and triggers.

```typescript
interface SubmitFormState {
    email: string;
    discountCode: string;
    address: { zip: string; country: string };
    tags: string[];
}

@Store()
@Validate({
    rules: storeRules<SubmitFormState>({
        email: { required: true, email: true, message: 'Please enter a valid email address' },
        discountCode: {
            customAsync: async (value: string, component: any) =>
                !value || await component.validateDiscountCode(value),
            message: 'Invalid discount code',
        },
        address: {
            zip: { required: true, pattern: /^\d{4,10}$/, message: 'Please enter a valid ZIP code' },
            country: { required: true, minLength: 2, message: 'Please enter your country' },
        },
        tags: { required: true, minLength: 1, message: 'Add at least one tag' },
    }),
    config: { trigger: 'all', runOn: 'both' },
})
submitFormStore: SubmitFormState = {
    email: '',
    discountCode: '',
    address: { zip: '', country: '' },
    tags: [],
};

@Server()
async validateDiscountCode(code: string): Promise<boolean> {
    return ['SAVE10', 'WELCOME'].includes(code.toUpperCase());
}
```

Update the store on `@input`, and validate on `@input` and `@blur`:

```ts
@Client()
handleInput(field: 'email' | 'discountCode', event: Event) {
    this.submitFormStore[field] = (event.target as HTMLInputElement).value;
    this.validateProperty(`submitFormStore.${field}`, 'input');
}

@Client()
handleBlur(path: string) {
    this.validateProperty(path, 'blur');
}

@Server()
async handleSubmit() {
    console.log('Form submitted:', this.submitFormStore);
}

render() {
    return html`
        <form @submit=${preventDefault(this.handleSubmit)}>
            <label for="email">Email</label>
            <input
                type="email"
                id="email"
                .value="${this.submitFormStore.email}"
                @input="${(e: Event) => this.handleInput('email', e)}"
                @blur="${() => this.handleBlur('submitFormStore.email')}"
            />
            ${this.hasError('submitFormStore.email') ? html`<span>${this.getError('submitFormStore.email')}</span>` : ''}
            <button type="submit">Submit</button>
        </form>
    `;
}
```

The [complete example](https://github.com/cossackframework/cossack/blob/master/packages/framework/src/pages/store-validation/index.ts) is in the repository.
