# CMS Invariants

Rules that every CMS code path keeps. Each rule has one owner. Other code calls the owner and does not repeat the check.

## 1. Locked entries

An entry is locked when it has a password or is members-only.

| Who | Gets |
| --- | --- |
| A principal that may update the entry | Everything |
| Other readers | The reader's view: core fields without `summary`, taxonomies and the lock flags. Never the password or the content. |
| A site visitor | The password form or the sign-in prompt, then the body |

Owners: `packages/cms/src/server/locked.ts` (`isLockedRecord`, `withheldFieldNames`, `lockedView`) and the repository's `readerViews()`. The application's `entryLock` owns the site's gate.

- Revisions, events, outbox payloads, hook arguments, search rows, API answers and dashboard tools carry the reader's view.
- `get` and `list` return whole records, because the site page needs the body for members and the password for the unlock check. Do not render or send such a record without `entryLock` or `readerViews()`.
- A plugin or webhook that needs the full record reads it with its own grant. An automation runs as its author.
- Theme bindings and the `entry` given to themes come from `entryLock`'s result.
- Find-and-replace and the SEO tool show only entries that the principal may update. `password` is never replaceable.

## 2. Session assurance

Owner: `cmsPrincipal` in `packages/cms/app/src/cms/middleware.ts`. When the settings require two-step sign-in, a staff session without a second factor gets the anonymous principal. Its API requests answer 403 `CMS_SECOND_FACTOR_REQUIRED`, except `/api/auth/*` and the visitor routes for comments, search, recovery, payment webhooks, menus and forms.

Code decides with `c.get('principal')`, never with `c.get('user')` or the session. "Signed in" means `principal.kind === 'user'`. Only the security page and sign-out are exempt.

## 3. Server methods

Client `@State` is input, never proof. Each `@Server` method reads again what it acts on, from route parameters or the database.

- A page reads its collection and ID from `c.req.param`, not from its state.
- Field definitions come from the host before a value is checked or written.
- Only `cms.entries.translate` can join an entry to a translation group. A save may keep or clear `translationGroup`. A save of shared fields reaches at most `SHARED_MEMBERS` entries.
- `packages/cossack/tests/generated-runtime-cms-access.test.js` calls every route and `@Server` method as each kind of user. A new method fails until it has an expected row.

## 4. Writes and side effects

A side effect that must follow a write is an outbox row in the same batch. Work done in the process after a commit must be safe to lose, or be repeated by the user's next action.

- In the process: cache-purge queueing, `ready()` reloads, last-used times, draft timers.
- In the batch: redirects after a path change (`paths.moved`), `user.signed-in`, `note.announced`.
- `user.registered` spans two databases, so it follows the account write and is deduplicated by its ID. The recovery audit row is written before the reset, so without an audit row there is no reset link.
- Every write `kind` has a reconciler (`packages/cms/src/server/reconcile.ts`), even one that only drops the pending write.

## 5. Request budget

Owner: the RomeDB binding (`MAX_STATEMENTS`, `maxRequestBytes()`, `maxResultBytes()`). `packages/cms/src/server/budget.ts` cuts work to fit.

- No code hardcodes a statement count or a byte limit.
- A bulk read of documents reads pages that fit the result budget.
- A write that is too large for one request fails as `CMS_LIMIT` with a message, never as a raw RomeDB error.
