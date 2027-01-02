---
title: "Validation"
description: "Check the input of server methods, forms, API routes and config files."
---

# Validation

A schema describes valid input. The same schema works in `@Server({ input })`, [`createForm()`](./forms.md), [`getFormData()`](./forms.md#your-own-handler), [`defineApi()`](./api-routes.md), [config files](./config.md#checked-values), jobs, notifications and workflows.

Write it with `input`, or with another [Standard Schema](https://standardschema.dev) library, such as Zod or Valibot. Use a schema on every `@Server` method with arguments. [`cossack check`](./cossack-cli.md#cossack-check) reports a method without one as an error. See [Safe Server Methods](./safe-server-methods.md).

```typescript
import { Server } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';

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

Invalid input rejects the call with status 400 and `COSSACK_VALIDATION_FAILED`. In the browser, `error.fieldErrors` contains the first message of each path, for example `{ 'profile.email': 'Please enter a valid email address', 'tags.0': '…' }`. The key `_` holds an error of the whole input.

A method without `input` receives whatever the client sends. If it then throws a `TypeError`, the answer is 500.

For several arguments, use one schema per argument. The first part of their error paths is the position:

```typescript
@Server({ input: input.args(input.string({ maxLength: 200 }), input.boolean(), input.record<Draft>()) })
async rename(id: string, notify: boolean, draft: Draft) { /* ... */ }
```

## Input builders

| Builder | Accepts |
| :--- | :--- |
| `input.string(rules)` | A string. Rules: `required` (not blank), `minLength`, `maxLength`, `pattern`, `email`, `url`. With `required: false`, an empty string passes the other rules. |
| `input.number({ coerce, integer, min, max })` | A finite number. With `coerce`, also a decimal string. |
| `input.boolean({ coerce })` | A boolean. With `coerce`, also `true/1/on/yes` and `false/0/off/no`. |
| `input.literal(value)`, `input.enum(['draft', 'published'])` | Exactly these values. |
| `input.date({ coerce })` | A `Date`. With `coerce`, also a UTC ISO string such as `2026-10-03T00:00:00.000Z`, for example from a form. |
| `input.object(shape, { unknownKeys })` | A plain object. Unknown keys fail, or are removed with `unknownKeys: 'strip'`. |
| `input.record<T>()` | Any plain object. The method must check its values. |
| `input.array(item, { minItems, maxItems })` | An array. The default maximum is 1,024 items. |
| `input.file({ maxBytes, mediaTypes })` | An uploaded `File`. The media type comes from the client and is not checked against the content. |
| `input.upload({ mediaTypes })` | The file of a method with `@Server({ upload: { maxBytes } })`. See [Stream a large file](./rpc.md#stream-a-large-file). |
| `input.args(...schemas)` | Several arguments. |

Add `.optional()` to allow `undefined`, and `.nullable()` to allow `null`. Input can have up to 32 levels and 4,096 values.

### Descriptions

`.describe(text)` explains a field to a model that calls a [tool](./ai.md#tools). It does not change the check:

```typescript
input.string({ maxLength: 20 }).describe('The number on the invoice, such as A-1042.');
```

### Messages

`message` replaces the message of a rule. To translate it, pass a function. It runs at each check:

```typescript
input.string({ required: true, message: () => __('Enter your name.') });
```

### Your own checks

Use `.refine()` for your own check. Return `false` for a field error. If the function throws, the call fails with an internal error. Do not write data in it.

```typescript
const nameInput = input.string().refine(async (name, { signal }) => {
    return await isAvailable(name, signal); // Application-supplied lookup.
}, 'That name is already taken.');
```

To compare two fields, put `.refine()` on the object and name the field that shows the error:

```typescript
const newPassword = input.object({ password: input.string({ minLength: 8 }), confirm: input.string() })
    .refine(value => value.password === value.confirm, { path: 'confirm', message: 'The passwords do not match.' });
```

- Access to a record is a separate check. See [resource policies](./authorization.md#typed-resource-policies).
- Write the `@Server` options as a literal object. The build removes the schema from the browser code, unless browser code such as a form uses it.
- Only calls from the browser are checked, not calls from your own server code.

## Check a value yourself

```typescript
import { validate } from '@cossackframework/core/input';

const { valid, data, errors } = await validate(saveInput, value);
```

`validate()` works with every schema and does not throw for invalid input. A schema from `input` also has `parse()`, which returns the data or throws an `ActionValidationError`. `RawInputOf` is the type before parsing, and `InputOf` the type after it.
