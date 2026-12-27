# Forms and validation

Code: `standard-schema.ts`, `input-schema.ts` and `form.ts` in `packages/core/src/shared`. User guides: [forms](../docs/forms.md), [validation](../docs/validation.md).

## Decisions

- **One rule language: Standard Schema v1.** Every place that checks input takes any [Standard Schema](https://standardschema.dev) validator: `@Server({ input })`, `createForm()`, `getFormData()`, `defineApi()`, config files, jobs, notifications and workflows. The type interface is copied into core, so there is no dependency.
- **`input` is one validator of many.** It implements the same interface, for projects without Zod or Valibot. It runs synchronously unless a `refine()` returns a promise. `input.object()`, `input.array()` and `input.args()` also take schemas of other libraries.
- **One error shape.** Errors are a flat record: the key is the path with dots (`address.city`, `items.0.name`), the value is the first message. `_` holds an error of the whole value. RPC, `defineApi()`, `getFormData()` and forms use it. `defineApi()` puts `params`, `query` or `body` before the path.
- **One form object.** `createForm(this, schema, { values, action })` replaces `@Validate`, `createFormController()`, `createFormBindings()` and `createUiFormBindings()`. It belongs to a component and renders it again after each change.
- **The server method owns the check.** `action: this.send` names a `@Server({ input })` method. `createForm()` throws on the server when that method has no `input`. The build still removes `input` and `authorize` from the browser. A schema stays in the browser only if browser code, such as a form, uses it. A binding that only `authorize` uses must not stay.
- **The browser sends raw values.** A schema with a transform would fail when the server parses its own output. So a server method gets the values as typed, and the server parses them. A function as `action` runs in the browser and gets the parsed data.

## Example

```ts
const contact = z.object({ email: z.email(), message: z.string().min(10) });

@Page({ transport: 'http' })
export default class ContactPage extends Cossack {
  form = createForm(this, contact, { values: { email: '', message: '' }, action: this.send });

  @Server({ input: contact })
  async send(data: z.output<typeof contact>) { await save(data); }

  post() { return this.form.post(); }

  render() {
    const email = this.form.field('email');
    return html`<form ...=${this.form.attributes}>
      <label ...=${email.label}>Email</label>
      <input type="email" ...=${email.input} />
      <p ...=${email.message}>${email.error}</p>
      <button ?disabled=${this.form.pending}>Send</button>
    </form>`;
  }
}
```

## Submit in the browser

1. Check the values. Show the errors and focus the first invalid control, or
2. call the action with the raw values (server method) or the parsed data (function).
3. Field errors of the server go to the fields. A message that is meant for the user (`ClientVisibleError`, rate limit, sign-in) goes to `form.error`. Any other failure gives a general message, and unexpected browser errors also go to the console.

An error for a path that no rendered field shows goes to `form.error`, so it is never lost.

A field is checked first when the user leaves it after a change (`validateOn: 'blur'`), and then on each input while it has an error. A Standard Schema has no check for one field, so the form runs the whole schema and shows only the errors of the fields that are due.

## Submit without JavaScript

`form.attributes` always sets `method="post"`, so a form never puts a password into the URL. `form.post()` in the page's `post()`:

1. reads the form data in the shape of `values`: a missing checkbox is `false`, `items[0][name]` is an array item;
2. runs the rate limit, `input`, `authorize` and the method, as for a call from the browser;
3. answers the response of the method, or a redirect to the page. The errors, the message and the typed values go into the flash cookie, and the form reads them on the next request.

Files and fields with a credential name are not kept, and `keep: false` turns it off. If the values are larger than 2 KB, only the errors are kept.

## State

The server sends the state of a form with the page only when it differs from `values`, for example after `form.reset(user)` in `init()` or after a post. Later calls do not send it, because the action has the data as its argument. A navigation to the same page keeps changed values.

## Config

A file in `src/config` can export `schema`. It checks what the factory returns, for each request, and must be synchronous. `requirements` stays a literal, because the build and the CLI read it without running the file. It lists what a deployment must provide, and `schema` holds the rules for values.

## Not included

- The CMS stores its field rules as data in the database, so it keeps its own field kinds.
- No codemod rewrites `@Validate` forms, because the template must change too. `cossack upgrade` lists the files that use a removed name.
