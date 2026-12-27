# Forms

A form is an entry of the built-in `forms` collection. Its `body` is blocks: inputs are block types, and core containers lay them out. Code: `packages/cms/src/forms.ts`, `form-builder.ts`, `modules/forms.ts`, `server/forms.ts`, and `form-view.ts`, `site-forms.ts`, `form.client.ts` in the application.

## Model

- An input is a block whose declaration has `input: { kind }`. Its `name` is the key of the value. Inputs are allowed only in a form. Plugins can ship input blocks.
- A repeater (`form/repeater`, kind `rows`) holds inputs but no other repeater. Values post as `repeater[row id][input]`, and errors use `repeater.<row id>.<input>`. The hidden template row has the ID `__row__`.
- An input with `multiple` posts its items under one repeated name. Errors use `<input>.<position>`.
- A condition is `Block.when`: `{ action, match, rules }`. `formVisibility` is the only evaluation, in the browser, on the server and in the editor. A hidden input is not required, and its value is not stored.
- `validateSubmission` is one pure function, used by the browser and the host.
- A form holds at most 48 inputs (`FORM_INPUT_LIMIT`), and a list at most 50 items or rows.

## Submissions

- Each form has its own table, `r__cms__form_<form id>`, so a large form has its own indexes. The table is named by ID, so a new slug moves no data. Names that start with `form_` are reserved.
- The host compares the declaration's hash at submit time and migrates that one table. A new input is a new field. A removed input keeps its stored values.
- Submission resources are not in `cms.schema.resources`. Only the host writes them. Reading needs `cms:submissions`.
- Uploaded files are private (`cms/private/forms/<form>/<submission>/`) and never appear in the media library.

## Submitting

`cms.forms.submit` runs in this order: enabled, schedule and limit, sign-in, bot check, validation, plugin filters, throttle, one-per-user rules, write.

- A filled trap field, or a form sent in under two seconds, is stored as `spam` and answered like any other. No hooks or emails run.
- One batch writes the submission, a receipt in `cms_form_sends` and the outbox event. The receipt is the reconciler's proof. The throttle is a counter in `cms_attempts`. With `store` off, only the receipt and the event are written.
- Emails and webhooks run from the outbox. `cms_form_mail` records each email, so a retry sends only what failed.
- Answers in a merge tag are escaped for Markdown. CSV cells that a spreadsheet can run as formulas are quoted.

## Without scripts

A form works as plain HTML. The post answers 303, and the page shows the result once from `cms_form_results`, so a refresh does not send again. Conditions hide blocks only when scripting is on, and the server applies them anyway. Add and Remove in a repeater post the form back.

The hooks are in [the hooks guide](../docs/cms/hooks.md).
