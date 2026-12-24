# Notification email providers and durable state

A [notification runtime](notifications.md) needs an email provider and a store. On Cloudflare, `cossack add notifications` sets up both.

## SMTP on Node

```ts
import { createNodeEmailSender } from '@cossackframework/node-adapter';
import { createSmtpNotificationEmailProvider } from '@cossackframework/node-adapter/notifications';

const provider = createSmtpNotificationEmailProvider(createNodeEmailSender({
  host: privateConfig.smtpHost,
  port: privateConfig.smtpPort,
  auth: { user: privateConfig.smtpUser, pass: privateConfig.smtpPassword },
}));
```

Pass it to the runtime as `email: { provider, from: 'notifications@example.com' }`. A message can be at most 256 KiB.

## Cloudflare Workers

```ts
import { createCloudflareNotificationEmailProvider } from '@cossackframework/framework/notifications';
const provider = createCloudflareNotificationEmailProvider(env.EMAIL);
```

Add `EMAIL: bindings.sendEmail()` to `env` in `cloudflare.config.ts`, and set up the sender domain in Cloudflare. See the [Workers email API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/) and the [binding restrictions](https://developers.cloudflare.com/email-service/configuration/send-bindings/).

## Uncertain sends

Both providers cannot prevent a duplicate for a repeated key. So if the connection breaks during a send, or the process stops, the status becomes `unknown` and the runtime does not send again. Look at the logs of the provider to find out whether the message left. If the server clearly refuses a message, the runtime can try again.

## Durable D1 notification store

```ts
import { createD1NotificationStore, notificationStateSchema } from '@cossackframework/framework/notifications';
const store = createD1NotificationStore(env.NOTIFICATION_STATE);
```

Create the table `cossack_notifications` with `notificationStateSchema` in a migration. `createSqlNotificationStore` from `@cossackframework/core/notifications` is the same store for any database with the `prepare().bind()` API of D1.

The generated setup uses the `JOB_STATE` database of the jobs feature and adds the migration `src/jobs/migrations/0002_notifications.sql`. A CMS project keeps the notifications in RomeDB, with [the job ledger](jobs.md#the-ledger-in-a-cms-project).

A database failure throws `NotificationPersistenceError` with the code `NOTIFICATION_STORE_FAILED`. One record can hold at most 256 KiB.

The table contains email addresses and message texts. Keep it private, and delete old rows yourself.
