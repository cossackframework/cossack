---
title: 'CMS Hooks'
description: 'The extension points of the CMS, how handlers run, and how a plugin defines its own points.'
---

# CMS Hooks

A hook is a named extension point. An action tells handlers that something happened. A filter passes a value through handlers, and each handler returns the next value. Plugins register handlers in `server.ts`.

## Registering a handler

```ts
import { afterCommit, beforeWrite } from '@cossackframework/cms';
import type { PluginContext } from '@cossackframework/cms/server';

export function register(context: PluginContext) {
  context.hooks.addFilter(beforeWrite, (draft, { input }) => {
    if (input.resource !== 'support-desk/tickets') return draft;
    if (typeof draft.subject !== 'string' || !draft.subject.trim()) throw new Error('A ticket needs a subject.');
    return { ...draft, subject: draft.subject.trim() };
  }, { priority: 5 });

  context.hooks.addAction(afterCommit, async (event, { signal }) => {
    if (event.resource !== 'support-desk/tickets' || event.topic !== 'resource.created') return;
    await context.fetch('https://api.example.com/tickets', { method: 'POST', body: JSON.stringify(event.record), signal });
  });
}
```

List each point in the [manifest](/docs/cms/manifest.md#hooks) with its version. The administrator then grants `hook:<point>`:

```json
"hooks": [{ "point": "cms.resource.before-write", "version": 1 }, { "point": "cms.resource.after-commit", "version": 1 }]
```

The second argument of a handler has `point`, `version`, `plugin`, `signal` and `deadline`. A filter also gets `input`.

### How handlers run

- A lower `priority` runs first. The default is 10.
- Values are frozen. A filter must return a new value and not change the old one.
- A filter stops at the first error. An error in a `before-*` filter rejects the write.
- An action runs all handlers. If a handler of an outbox action fails, only that plugin runs again.
- Outbox actions can arrive more than once. Use `eventId` to ignore repeats.
- Handlers of an inactive plugin do not run.
- A handler that fails, runs out of time or is cancelled gives a `HookError` with the code `COSSACK_HOOK_FAILED`, `COSSACK_HOOK_TIMEOUT` or `COSSACK_HOOK_CANCELLED`.

## Extension points

All points have version 1. The name in parentheses is the export of `@cossackframework/cms`. "Outbox" means that the action runs after the change is saved, and is retried if it fails. `actor` is `{ kind: 'user' | 'system' | 'anonymous', id }`.

### Resources

| Point | Kind | Deadline | Value and input |
| --- | --- | --- | --- |
| `cms.resource.before-write` (`beforeWrite`) | filter | 2 s | Value: the fields to write. Input: `resource`, `action` (`create`, `update`), `id`, `previous`, `actor`. |
| `cms.resource.after-commit` (`afterCommit`) | action, outbox | 10 s | `eventId`, `topic` (`resource.created`, `resource.updated`, `resource.deleted`), `resource`, `id`, `revision`, `actor`, `at`, `record` (null after a delete), `previousStatus`. |
| `cms.payment.event` (`paymentEvent`) | action, outbox | 15 s | `eventId`, `provider`, `type`, `completes`, `checkoutId`, `fromCheckout`, `reference`, `customerEmail`, `amount`, `currency`, `metadata`, `object`. |
| `cms.cache.purge` (`cachePurge`) | action, outbox | 15 s | `eventId`, `site`, `reason`, `tags`, `urls`. See [Cache](/docs/cms/cache.md). |

The `type` of a payment event is `checkout.completed`, `checkout.pending`, `payment.succeeded`, `payment.failed`, `subscription.updated`, `subscription.cancelled` or `refund`. One payment sends several events. Use the one with `completes: true` to deliver an order. For `refund`, `amount` is the amount of this refund, not the total.

### Forms

| Point | Kind | Deadline | Value and input |
| --- | --- | --- | --- |
| `cms.form.prefill` (`formPrefill`) | filter | 1 s | Value: the start values. Input: `form`, `actor`, `query`. |
| `cms.form.validate` (`formValidate`) | filter | 2 s | Value: errors by input name. Use `_form` for the whole form. Input: `form`, `actor`, `values`, `ip`, `userAgent`, `page`. |
| `cms.form.before-submit` (`formBeforeSubmit`) | filter | 2 s | Value: the values to store. Input: `form`, `actor`, `ip`, `userAgent`, `page`. |
| `cms.form.confirmation` (`formConfirmation`) | filter | 2 s | Value: `{ kind: 'message', message }` or `{ kind: 'redirect', url }`. Input: `form`, `submission`. |
| `cms.form.notification` (`formNotification`) | filter | 2 s | Value: the email (`to`, `subject`, `text`, `replyTo`), or null to cancel it. Input: `form`, `submission`, `rule`. |
| `cms.form.submitted` (`formSubmitted`) | action, outbox | 10 s | `eventId`, `form`, `submission`, `actor`, `at`, `stored`, `origin`. |

- `form` has `id`, `slug`, `title` and `inputs`.
- The value of a repeater is a list of rows, `{ _id, ...values }`. The key of an error in a row is `repeater.<row id>.<input>`.
- The value of an input with `multiple` is a list. The key of an item error is `<input>.<position>`.
- The value of a file input is a list of `{ id, name, size, type }`. Download the file from `GET /api/cms/forms/<form>/submissions/<id>/files/<file>` with the `cms:submissions` permission.

### Terms, comments and menus

| Point | Kind | Deadline | Value and input |
| --- | --- | --- | --- |
| `cms.term.before-save` (`termBeforeSave`) | filter | 2 s | Value: `name`, `slug`, `description`, `parent`, `icon`, `meta`. Input: `taxonomy`, `action`, `id`, `previous`, `actor`. |
| `cms.comment.before-save` (`commentBeforeSave`) | filter | 3 s | Value: `content`, `authorName`, `authorEmail`, `authorUrl`, `status`. Set `status: 'spam'` to hold a comment. Input: `collection`, `entry`, `parent`, `actor`, `ip`, `userAgent`. |
| `cms.menu.before-save` (`menuBeforeSave`) | filter | 2 s | Value: the items. Input: `id`, `name`, `actor`. |

Throw an error to refuse the change.

### Dashboard lists

| Point | Kind | Deadline | Value and input |
| --- | --- | --- | --- |
| `cms.dashboard.entry-actions` (`entryActions`) | filter | 1 s | Value: the quick actions of one entry. Input: `resource`, `actor`, `record`. |
| `cms.dashboard.entry-columns` (`entryColumns`) | filter | 2 s | Value: extra columns, `{ id, label, values }` with `values` by record ID. Input: `resource`, `actor`, `records`. |
| `cms.dashboard.bulk-actions` (`bulkActions`) | filter | 1 s | Value: the actions for the selected entries. Input: `resource`, `actor`. |

An action is one of these, with an optional `id` and `danger: true` for the destructive color:

- `{ label, href }` is a link.
- `{ label, command: { plugin, name }, confirm? }` runs a plugin command with `{ resource, id }` or `{ resource, ids }`.
- `{ id, label }` is a built-in action: `edit`, `duplicate`, `trash`, `delete`, `view`, `restore` or `delete-permanently`.

Return a new list to add, remove or move actions:

```ts
import { entryActions } from '@cossackframework/cms';

export function register(context: PluginContext) {
  context.hooks.addFilter(entryActions, (actions, { input: { resource, record } }) => {
    if (resource !== 'cms/posts') return actions;
    return [
      ...actions.filter(action => action.id !== 'duplicate'),
      { id: 'support-desk.ticket', label: 'Open a ticket', href: `/dashboard/support-desk/new?entry=${record.id}` },
    ];
  });
}
```

### Dashboard notices and taskbar

| Point | Kind | Deadline | Value and input |
| --- | --- | --- | --- |
| `cms.dashboard.notices` (`dashboardNotices`) | filter | 1 s | Value: up to 10 notices, `{ id, tone, message, href? }`. `tone` is `info`, `success`, `warning` or `error`. `message` has up to 300 characters. Input: `actor`. |
| `cms.dashboard.taskbar` (`dashboardTaskbar`) | filter | 1 s | Value: up to 20 items, `{ id, label, href, count?, tone? }`. Input: `actor`. |

Both run on every dashboard page, so cache what you count:

```ts
import { dashboardTaskbar } from '@cossackframework/cms';

export function register(context: PluginContext) {
  context.hooks.addFilter(dashboardTaskbar, async (items, { input: { actor } }) => {
    const waiting = await context.cache.remember('waiting', 60_000, () => countWaiting(actor));
    return waiting ? [...items, { id: 'shop.orders', label: 'Orders to ship', href: '/dashboard/shop', count: waiting, tone: 'warning' }] : items;
  });
}
```

### The site

| Point | Kind | Deadline | Value and input |
| --- | --- | --- | --- |
| `cms.site.entry-view` (`siteEntryView`) | filter | 1 s | Value: `title`, `excerpt`, and the blocks `before` and `after` the content (up to 10 each, not `core/html`). Input: `collection`, `id`, `url`, `record`, `signedIn`. It does not run for a locked entry. |
| `cms.site.markdown` (`siteMarkdown`) | filter | 1 s | Value: the Markdown of an entry. Input: `collection`, `id`, `url`, `record`. |

To add tags to the head of the page, use [`ui.ts`](/docs/cms/plugins.md#uits).

### Mail

| Point | Kind | Deadline | Value and input |
| --- | --- | --- | --- |
| `cms.mail.before-send` (`mailBeforeSend`) | filter | 2 s | Value: the email (`to`, `from`, `subject`, `text`, `html`, `replyTo?`), or null to cancel it. Input: `kind`, `plugin`, `site`. |

Every email of the site passes through this filter. `kind` is `verification`, `reset`, `magic-link`, `invitation`, `comment`, `note`, `automation`, `form`, `plugin` or `other`.

Grant this hook only to a plugin that you trust. The emails contain sign-in and password reset links.

- A filter cannot change `from`. It also cannot change `to` and `replyTo` for `verification`, `reset`, `magic-link`, `invitation` and `other`.
- The subject has at most 300 characters, `text` 100,000 and `html` 300,000. If `text` or `html` is too long or empty, the original is sent.
- If a filter fails, the email goes out without any changes from filters.

```ts
import { mailBeforeSend } from '@cossackframework/cms';

export function register(context: PluginContext) {
  context.hooks.addFilter(mailBeforeSend, (message, { input: { kind } }) => {
    if (message && kind === 'form') return { ...message, to: 'desk@example.com', subject: `[Web form] ${message.subject}` };
    return message;
  });
}
```

### Users

| Point | Kind | Deadline | Value and input |
| --- | --- | --- | --- |
| `cms.user.before-register` (`userBeforeRegister`) | filter | 2 s | Value: `{ email, name, roles, approval, refused }`. Set `refused` to a message to refuse the account, or `approval` to hold it for an administrator. The email cannot change. Input: `origin`. |
| `cms.user.registered` (`userRegistered`) | action, outbox | 10 s | `eventId`, `at`, `user` (`id`, `email`, `name`), `state` (`active`, `verification` or `approval`). |
| `cms.user.signed-in` (`userSignedIn`) | action, outbox | 10 s | `eventId`, `at`, `user`. |

```ts
import { userBeforeRegister } from '@cossackframework/cms';
import type { PluginContext } from '@cossackframework/cms/server';

export function register({ hooks }: PluginContext) {
    hooks.addFilter(userBeforeRegister, draft => draft.email.endsWith('@example.com')
        ? draft
        : { ...draft, refused: 'Register with your example.com address.' });
}
```

### Sites

| Point | Kind | Deadline | Value and input |
| --- | --- | --- | --- |
| `cms.site.created` (`siteCreated`) | action, outbox | 30 s | `eventId`, `at`, `site` (`id`, `name`, `host`), `admin` (`id`, `email`, `name`). It runs on the new site of a network, for the plugins that are active there. |

```ts
import { siteCreated, systemPrincipal } from '@cossackframework/cms';
import type { PluginContext } from '@cossackframework/cms/server';

export function register({ hooks, cms }: PluginContext) {
    hooks.addAction(siteCreated, async ({ site }) => {
        const branches = cms.resource('acme/branches');
        const principal = systemPrincipal('plugin:acme');
        if (!(await branches.get('main', { principal }))) await branches.create({ name: site.name }, { principal, id: 'main' });
    });
}
```

## Points a plugin provides

A plugin can define points for other plugins. Declare them in the manifest:

```json
"provides": [
  { "point": "shop.order-placed", "kind": "action", "version": 1 },
  { "point": "shop.price", "kind": "filter", "version": 1 }
]
```

Get a point by name and run it:

```ts
export function register(context: PluginContext) {
  const placed = context.hooks.point<{ total: number }>('shop.order-placed', 'action');
  const price = context.hooks.point<number, { sku: string }>('shop.price', 'filter');

  context.commands.add('order', async input => {
    const total = await context.hooks.applyFilters(price, Number(input.price), { sku: 'mug' });
    const report = await context.hooks.doAction(placed, { total });
    return { total, ok: report.ok };
  });
}
```

`doAction` returns `ok`, the `outcomes` by plugin and the `failed` plugins.

The other plugin lists the point in its `hooks` and adds a handler:

```ts
export function register(context: PluginContext) {
  context.hooks.addFilter(context.hooks.point<number, { sku: string }>('shop.price', 'filter'), value => value * 0.9);
}
```

- The order in which you install plugins does not matter.
- A plugin stays inactive if it uses a point that no installed plugin provides, or another version of it.
- Payload types are not checked at runtime. Increase `version` when you change the payload in an incompatible way.
