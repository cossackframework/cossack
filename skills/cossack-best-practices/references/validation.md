# Validation

One schema works in `@Server({ input })`, `createForm()`, `getFormData()`, `defineApi()`, `defineConfig()`, jobs, notifications and workflows. Use `input`, or another Standard Schema library such as Zod.

```typescript
import { Server } from '@cossackframework/core';
import { input, type InputOf } from '@cossackframework/core/input';

const saveInput = input.object({
    title: input.string({ required: true, maxLength: 200, message: 'Enter a title.' }),
    count: input.number({ coerce: true, integer: true, min: 1 }),
    tags: input.array(input.enum(['draft', 'published']), { maxItems: 8 }),
    note: input.string().optional(),
});

@Server({ input: saveInput })
async save(data: InputOf<typeof saveInput>) { /* data is valid */ }
```

- Use it on every `@Server` method with arguments. For several arguments, use `input.args(a, b)`.
- Write the options as a literal object in the decorator.
- Invalid input fails with `COSSACK_VALIDATION_FAILED`. `error.fieldErrors` is flat: `{ 'address.city': '…' }`. The key `_` is the whole input.

| Builder | Rules |
|---|---|
| `string` | `required`, `minLength`, `maxLength`, `pattern`, `email`, `url` |
| `number` | `coerce`, `integer`, `min`, `max` |
| `boolean`, `date` | `coerce` |
| `array(item)` | `minItems`, `maxItems` |
| `object(shape)` | `unknownKeys: 'strip'`. Otherwise an unknown key fails |
| `file`, `upload` | `maxBytes`, `mediaTypes` |
| `enum`, `literal`, `record`, `args` | |

- Each rule object takes `message`. To translate it, pass a function: `message: () => __('Enter a title.')`.
- `.optional()` allows `undefined`, `.nullable()` allows `null`.
- An optional text field of a form is `''`, not missing. Use `required: false` with `email`, `url`, `pattern` or `minLength`.
- Posted values are strings. Use `coerce`.

Your own check, also async:

```typescript
input.object({ password: input.string({ minLength: 8 }), confirm: input.string() })
    .refine(value => value.password === value.confirm, { path: 'confirm', message: 'The passwords do not match.' });
```

A check that needs the database belongs in the server method: `throw new ActionValidationError({ code: 'Invalid code' })`.

Check a value yourself: `const { valid, data, errors } = await validate(schema, value)`.

See `docs/validation.md`.
