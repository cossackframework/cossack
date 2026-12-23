# Notifications

A notification is a message to one user, by email or in the app. You define templates, and the runtime checks the preferences of the user, stores the message and sends it through a [job](jobs.md).

On Cloudflare, `cossack add notifications` creates `src/notifications/index.ts` with an example template, a store, an email provider and the job. It needs the `jobs` feature. `MAIL_FROM` is the sender address. Users receive nothing until their preference in `cossack_notification_preferences` is on.

```ts
import { input } from '@cossackframework/core/input';
import {
  createNotificationRuntime, defineNotificationTemplate, notificationHtml,
} from '@cossackframework/core/notifications';

const welcome = defineNotificationTemplate({
  schema: input.object({ name: input.string({ required: true }) }),
  render: ({ name }) => ({
    subject: 'Welcome',
    text: `Hello ${name}`,
    html: notificationHtml`<p>Hello ${name}</p>`,
  }),
});

const notifications = createNotificationRuntime({
  namespace: 'application-notifications',
  templates: { welcome },
  store: notificationStore,
  email: { from: 'hello@example.com', provider: emailProvider },
  preferences: ({ recipient, template, channel }) =>
    preferenceStore.isEnabled(recipient.tenantId, recipient.userId, template, channel),
  dispatch: (id, recipient) => jobs.dispatch('notification', { id }, {
    scope: { tenantId: recipient.tenantId, actorId: recipient.userId },
    idempotencyKey: id,
  }),
});
```

Register the job `notification` with the schema `input.object({ id: input.string() })` and a handler that awaits `notifications.deliver(payload.id)`. See [providers](notification-providers.md) for the store and the email provider.

| Option | Default | Rule |
| --- | --- | --- |
| `maxAttempts` | 3 | The `maxAttempts` of the job must be at least as high |
| `leaseMs` | 60,000 | Must be longer than the timeout of the email provider |

## Send

```ts
await notifications.enqueue('welcome', { name: account.name }, {
  recipient: { tenantId: session.tenantId, userId: account.id, email: account.email },
  channel: 'email', // or 'in-app'
  idempotencyKey: `account-created:${account.id}`,
});
```

Take the recipient from the signed-in session or your database, never from the request body. A second call with the same key and content does not create a second message. The same key with other content is an error.

The runtime asks `preferences` when you enqueue and again before it sends. If the user turned the channel off before, `enqueue` returns `suppressed`. If they turned it off later, the status becomes `failed` with `NOTIFICATION_PREFERENCE_DISABLED`.

## In-app list

- `list({ tenantId, userId })` returns the delivered in-app messages of a user.
- `setRead(id, recipient, true)` marks a message as read, and `false` as unread.

Both use only the recipient that you pass, so pass the signed-in user.

## Status

`inspect(id)` returns the status, the attempts and the error code, without the message or the address.

| Status | Meaning |
| --- | --- |
| `queued` | Stored, not sent yet |
| `provider-accepted` | The email provider accepted the message |
| `delivered` | The in-app message is visible, or the provider confirmed the email |
| `failed` | The message was refused, or the user turned it off |
| `unknown` | It is not clear whether the email was sent. The runtime does not send it again |

If your provider sends delivery webhooks, authenticate the webhook and then call `recordDelivered(id, { messageId })`.

## Templates

`notificationHtml` escapes every value. It does not check URLs, and it does not make values safe inside `<script>` or `<style>`. Template data must be plain JSON.

`await notifications.preview('welcome', { name: 'Ada' })` renders a template without storing or sending anything.

## Your own email provider

Implement `EmailDeliveryProvider`:

- `send(message, context)` returns `{ status: 'provider-accepted', messageId? }`.
- `idempotency` is `provider` only if the service never sends twice for the same `idempotencyKey`. Otherwise it is `none`.
- If the service refused the message, throw `new NotificationDeliveryError('rejected', { retryable: true })`.
- If you do not know the result, for example after a lost connection, throw `NotificationDeliveryError('unknown')`. Do not report it as `rejected`, or the user can receive the email twice.

In tests, use `MemoryNotificationStore`.
