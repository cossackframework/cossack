# Validation

- `@Server({ input })` checks what the browser sends. Use it on every `@Server` method with arguments.
- `@Validate` checks form fields and shows messages. It does not protect the server.

## Arguments of server methods

```typescript
import { input, Server, type InputOf } from '@cossackframework/core';

const saveInput = input.object({
    title: input.string({ required: true, maxLength: 200 }),
    count: input.number({ coerce: true, integer: true, min: 1 }),
    tags: input.array(input.enum(['draft', 'published']), { maxItems: 8 }),
    note: input.string().optional(),
});

@Server({ input: saveInput })
async save(data: InputOf<typeof saveInput>) { /* data is valid */ }
```

Invalid input fails with `COSSACK_VALIDATION_FAILED`, and `error.fieldErrors` has the messages. Other builders: `boolean`, `literal`, `date`, `record`, `file`, `upload`, and `args` for several arguments. Write the options as a literal object in the decorator.

## Form fields

```typescript
import { Cossack, Page, Store, Validate, Client, Server, storeRules } from '@cossackframework/core';
import { html, preventDefault } from '@cossackframework/renderer';

interface FormState { email: string; address: { zip: string }; tags: string[] }

@Page()
export default class ProfileForm extends Cossack {
    @Store()
    @Validate({
        rules: storeRules<FormState>({
            email: { required: true, email: true, message: 'Enter a valid email' },
            address: { zip: { required: true, pattern: /^\d{4,10}$/, message: 'Invalid ZIP' } },
            tags: { required: true, minLength: 1, message: 'Add at least one tag' },
        }),
    })
    form: FormState = { email: '', address: { zip: '' }, tags: [] };

    @Store() errors: Record<string, string> = {}; // required, or no error shows

    @Client()
    handleEmail(event: Event) {
        this.form.email = (event.target as HTMLInputElement).value;
        this.validateProperty('form.email', 'input');
    }

    @Client()
    async submit() {
        if (await this.validateAll()) await this.save(this.form);
    }

    @Server({ input: profileInput }) // an input.object() with the same fields
    async save(data: ProfileInput) { /* ... */ }

    render() {
        return html`<form @submit=${preventDefault(this.submit)}>
            <input .value=${this.form.email} @input=${this.handleEmail} />
            ${this.hasError('form.email') ? html`<span>${this.getError('form.email')}</span>` : ''}
            <button>Save</button>
        </form>`;
    }
}
```

- Put `@Validate` below `@State`, `@ClientState`, `@Store` or `@ClientStore`. For `@State`, pass one rule object: `rules: { required: true }`.
- Rule keys are relative to the store. `validateProperty`, `getError` and `hasError` take the full path, such as `form.address.zip`.
- `clearErrors()` removes all errors.

| Rule | Value |
|---|---|
| `required`, `email`, `url` | `true` |
| `minLength`, `maxLength` | Length of a string or array |
| `min`, `max` | Number |
| `pattern` | `RegExp` |
| `custom` | `(value) => boolean` |
| `customAsync` | `(value, component) => Promise<boolean>`. Can call a `@Server` method |
| `coerce` | `'number'`, `'boolean'`, `'date'` |
| `message` | Error message |

| `config` | Default |
|---|---|
| `trigger` | `'all'`. Or `'input'`, `'blur'`, `'submit'` |
| `runOn` | `'both'`. Or `'client'`, `'server'` |
| `errorProperty` | `'errors'` |
| `debounce` | `0` ms |

```typescript
customAsync: async (value: string, component: any) =>
    !value || await component.checkUsernameAvailable(value),
```

## Posted forms and `coerce`

Posted values are strings. `coerce` converts them before the other rules run:

```typescript
const { data, valid } = await this.c.getFormData<SignupForm>({
    rules: storeRules<SignupForm>({
        age: { coerce: 'number', min: 18, message: 'Must be 18+' },
        tos: { coerce: 'boolean', required: true, message: 'Accept the terms' },
        birthday: { coerce: 'date' },
    }),
});
if (valid) data.age; // number
```

`@Validate` uses the converted value only for the check and does not change the field.

`required` runs before `coerce`, so a posted `"false"` passes it. An unchecked box sends nothing, so it fails as expected.
