---
title: "Form Validation"
description: "Validate the input of server methods and the fields of forms."
---

# Form Validation

There are two tools:

- `@Server({ input })` checks the arguments that a browser sends to a server method. Use it on every `@Server` method.
- `@Validate` checks the fields of a form and shows errors to the user.

## Validated server actions

Declare the input with `input`, and use `InputOf` for the parameter type:

```typescript
import { input, Server, type InputOf } from '@cossackframework/core';

const saveInput = input.object({
    title: input.string({ required: true, minLength: 3, maxLength: 200 }),
    count: input.number({ coerce: true, integer: true, min: 1 }),
    profile: input.object({ email: input.string({ email: true }) }),
    tags: input.array(input.enum(['draft', 'published']), { maxItems: 8 }),
    note: input.string().optional(),
});

type SaveInput = InputOf<typeof saveInput>;

// Inside a Cossack component or service:
@Server({ input: saveInput })
async save(data: SaveInput) {
    // data.count is a number. No unlisted field reaches this method.
    return { title: data.title, count: data.count };
}
```

Invalid input rejects the call with status 400 and `COSSACK_VALIDATION_FAILED`. In the browser, `error.fieldErrors` contains the messages in the shape of the input, for example `{ profile: { email: 'Invalid email address' }, tags: { 0: '…' } }`. The key `_` holds errors of the object or array itself.

A method without `input` receives whatever the client sends. If it then throws a `TypeError`, the answer is 500.

For several arguments, use one schema per argument. Their errors use the position as the key:

```typescript
@Server({ input: input.args(input.string({ maxLength: 200 }), input.boolean(), input.record<Draft>()) })
async rename(id: string, notify: boolean, draft: Draft) { /* ... */ }
```

| Builder | Accepts |
| :--- | :--- |
| `input.string(rules)` | A string. Rules: `required` (not blank), `minLength`, `maxLength`, `pattern`, `email`, `url`. |
| `input.number({ coerce, integer, min, max })` | A finite number. With `coerce`, also a decimal string. |
| `input.boolean({ coerce })` | A boolean. With `coerce`, also `true/1/on/yes` and `false/0/off/no`. |
| `input.literal(value)`, `input.enum(['draft', 'published'])` | Exactly these values. |
| `input.date({ coerce })` | A `Date`. Calls send dates as strings, so use `coerce: true`. It accepts UTC ISO strings such as `2026-10-03T00:00:00.000Z`. |
| `input.object(shape, { unknownKeys })` | A plain object. Unknown keys fail, or are removed with `unknownKeys: 'strip'`. |
| `input.record<T>()` | Any plain object. The method must check its values. |
| `input.array(item, { minItems, maxItems })` | An array. The default maximum is 1,024 items. |
| `input.file({ maxBytes, mediaTypes })` | An uploaded `File`. The media type comes from the client and is not checked against the content. |
| `input.upload({ mediaTypes })` | The file of a method with `@Server({ upload: { maxBytes } })`. See [Stream a large file](./rpc.md#stream-a-large-file). |
| `input.args(...schemas)` | Several arguments. |

Add `.optional()` to allow `undefined`, and `.nullable()` to allow `null`. Input can have up to 32 levels and 4,096 values.

Use `.refine()` for your own check. Return `false` for a field error. If the function throws, the call fails with an internal error. Do not write data in it.

```typescript
const nameInput = input.string().refine(async (name, { signal }) => {
    return await isAvailable(name, signal); // Application-supplied lookup.
}, 'That name is already taken.');
```

- Access to a record is a separate check. See [resource policies](./authorization.md#typed-resource-policies).
- Write the `@Server` options as a literal object. The build removes the schema from the client bundle, and it fails if client code uses the schema. If you import a schema, keep it in a file without client code.
- Only calls from the browser are checked. In an API handler, call `await schema.parse(raw, { signal })`. `RawInputOf` is the type before parsing. `@cossackframework/core/input` exports the helpers without the component code.

## Usage

`@Validate` adds rules to a `@State`, `@ClientState`, `@Store`, or `@ClientStore` field. The messages are in `errors`:

```typescript
import { Cossack, Page, State, Validate, Client } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ transport: 'http' })
export default class LoginForm extends Cossack {
    @State()
    @Validate({
        rules: { required: true, email: true, message: 'Please enter a valid email' }
    })
    email: string = '';

    @State()
    errors: Record<string, string> = {};

    @Client()
    handleInput(event: Event) {
        this.email = (event.target as HTMLInputElement).value;
        this.validateProperty('email', 'input');
    }

    @Client()
    async handleSubmit(event: Event) {
        event.preventDefault();
        if (await this.validateAll()) {
            // Send the form.
        }
    }

    render() {
        return html`
            <form @submit=${this.handleSubmit}>
                <input .value=${this.email} @input=${this.handleInput} />
                ${this.hasError('email') ? html`<span>${this.getError('email')}</span>` : ''}
                <button type="submit">Sign in</button>
            </form>
        `;
    }
}
```

| Method | Behavior |
| :--- | :--- |
| `validateProperty(name, trigger?)` | Validates one field and resolves to `true` if it is valid. |
| `validateAll()` | Validates every field with rules. |
| `getError(name)`, `hasError(name)` | Reads the error of a field. |
| `clearErrors()` | Removes all errors. |

To show an error from another source, import `setValidationError(this, 'email', message)` and `clearValidationError(this, 'email')` from core.

## Validation Rules

| Rule | Type | Description |
| :--- | :--- | :--- |
| `required` | `boolean` | Field cannot be empty |
| `minLength` | `number` | Minimum string/array length |
| `maxLength` | `number` | Maximum string/array length |
| `min` | `number` | Minimum numeric value |
| `max` | `number` | Maximum numeric value |
| `pattern` | `RegExp` | Must match regex pattern |
| `email` | `boolean` | Must be valid email format |
| `url` | `boolean` | Must be valid URL (http/https) |
| `custom` | `(value: any) => boolean` | Custom synchronous validator |
| `customAsync` | `(value: any, component?: any) => Promise<boolean>` | Custom async validator |
| `coerce` | `'number' \| 'boolean' \| 'date'` | Coerce the value before validating (see [Coercion](#coercion)) |
| `message` | `string` | Custom error message |

## Validation Config

| Option | Default | Description |
| :--- | :--- | :--- |
| `trigger` | `'all'` | `'input'`, `'blur'`, `'submit'`, or `'all'`. `validateProperty(name, trigger)` skips fields with another trigger. |
| `runOn` | `'both'` | `'client'`, `'server'`, or `'both'`. |
| `errorProperty` | `'errors'` | The field that stores the messages. |

Pass them as `@Validate({ rules, config: { trigger: 'blur' } })`.

## Async Validation with Server Methods

`customAsync` receives the component, so it can call a server method:

```typescript
@State()
@Validate({
    rules: {
        required: true,
        customAsync: async (value: string, component: any) => {
            if (!value) return true;
            return await component.checkUsernameAvailable(value);
        },
        message: 'Username is already taken'
    }
})
username: string = '';

@Server()
async checkUsernameAvailable(username: string): Promise<boolean> {
    const existing = await db.query('SELECT ... WHERE username = ?', [username]);
    return existing.length === 0;
}
```

## Validating Stores

For a store, pass rules in the shape of the store. `storeRules<T>()` checks the field names:

```typescript
import { Cossack, Page, Store, Validate, Client, storeRules } from '@cossackframework/core';

interface FormState {
    email: string;
    password: string;
    address: { zip: string };
    tags: string[];
}

@Page({ transport: 'http' })
export default class StoreFormDemo extends Cossack {
    @Store()
    @Validate({
        rules: storeRules<FormState>({
            email: { required: true, email: true, message: 'Please enter a valid email' },
            password: { required: true, minLength: 8, message: 'Password must be at least 8 characters' },
            address: { zip: { required: true, pattern: /^\d{4,10}$/, message: 'Invalid ZIP' } },
            tags: { required: true, minLength: 1, message: 'Add at least one tag' },
        }),
        config: { trigger: 'all', runOn: 'both' },
    })
    form: FormState = { email: '', password: '', address: { zip: '' }, tags: [] };

    @Store() errors: Record<string, string> = {};

    @Client()
    handleInput(field: string, event: Event) {
        (this.form as any)[field] = (event.target as HTMLInputElement).value;
        this.validateProperty(`form.${field}`, 'input');
    }
}
```

Use the full path at runtime: `this.getError('form.address.zip')`. The keys in `errors` are these paths too. An array is validated as a whole.

## Coercion

Form data arrives as strings. `coerce` converts a value before the other rules run:

| Mode | Result | Invalid |
| :--- | :--- | :--- |
| `'number'` | `Number(value)` | Not a number |
| `'boolean'` | `true` for `true`, `1`, `on`, and `yes`, else `false` | never |
| `'date'` | `new Date(value)` | Not a date |

```typescript
interface SignupForm { age: number; tos: boolean; birthday: Date }

const { data, valid } = await this.c.getFormData<SignupForm>({
    rules: storeRules<SignupForm>({
        age:      { coerce: 'number', min: 18, message: 'Must be 18+' },
        tos:      { coerce: 'boolean', required: true, message: 'You must accept the terms' },
        birthday: { coerce: 'date', message: 'Enter a valid date' },
    }),
});

if (valid) {
    data.age;       // number  (e.g. 25, not "25")
    data.tos;       // boolean
    data.birthday;  // Date
}
```

Empty values are not converted. `getFormData` and `validateObject` return the converted values. `@Validate` only uses them for the rules and does not change the field.

## Validating Plain Objects

`validateObject` runs the same rules without a component. It returns `data`, `errors` in the shape of the object, `flatErrors` by path, and `valid`:

```typescript
import { validateObject, storeRules } from '@cossackframework/core';

const { data, errors, valid } = await validateObject<SignupForm>(parsed, storeRules<SignupForm>({
    age: { coerce: 'number', min: 18 },
}));
```

`validateValue(value, rule)` and `validateValueAsync(value, rule)` check one value and return `{ valid, message?, value? }`.
