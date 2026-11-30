# Phone codes

Status: spec, not built (2026-11-30). Request R12 (2) from RomeDB Cloud.

## Why

Some people sign in more easily with a code sent to their phone than with a password or an
email link. RomeDB Cloud does not need it now. Cossack applications built on RomeDB do,
because Supabase Auth offers it. A phone code is also a second step for accounts that have
no authenticator app.

## Decisions

- **The application sends the SMS, not Cossack.** `DashboardConfig` gets
  `sms: { send(message: { to: string; text: string; kind: 'sign-in' | 'second-step' | 'verify' }) }`,
  given in `src/dashboard.config.ts`. A project writes the call to its provider (Twilio,
  Vonage, Cloudflare partners) in a few lines. The docs show one example. Without `sms`,
  phone codes are off whatever `authMethods` says, as links are off without an email
  sender.
- **Two uses, each its own switch.** `'phone'` in `authMethods` lets people sign in with a
  code. `security.phoneSecondStep: true` offers the code as a second step. Both are off by
  default.
- **A phone number is verified before it counts.** Profile → Security adds the number and
  confirms it with a code. The number is stored in E.164 form (`+4915112345678`) in
  `user_security.phone`, with `phone_confirmed_at`. One number belongs to one account in
  each database (a unique index). That is a host step with a migration, which raises
  `cossack.hostTemplate`.
- **The code.** Six digits, from `crypto.getRandomValues`. The row in `auth_challenges`
  (kind `phone`) holds its SHA-256. It lives 5 minutes, allows 5 tries, and works once.
  A new code replaces the earlier one.
- **No factor counts twice.** A code sign-in counts as one factor. An account with an
  authenticator app or a passkey still gives it after the code. A code sign-in cannot be
  followed by a code second step: such an account must use its other factor.
- **Limits against SMS fraud.** Every SMS costs money, and attackers request codes to paid
  numbers (SMS pumping). So:
  - The sign-in page has the Turnstile check when it is on, as it does for passwords.
  - Codes per number: 3 an hour. Codes per client address: 10 an hour. Codes per host: a
    configured number a day (`sms.dailyLimit`, default 200), after which the page says to
    use another method.
  - `sms.countries` lists the calling codes the application accepts (for example
    `['+49', '+43']`). There is no default: the project must name them.
  - The page answers the same whether an account has the number, as the link page does.
- **Recovery.** Losing the phone is the same as losing an authenticator: recovery codes,
  or an administrator. A phone number cannot reset a password.

## Steps

1. The `sms` key, the `phone` and `phone_confirmed_at` columns, the host step and the
   migration. Add and confirm a number in Profile → Security.
2. `'phone'` in `authMethods`: the sign-in page's phone tab, the code page, the limits, and
   the audit entries.
3. `security.phoneSecondStep`: the code on `/auth/two-factor`, and the rules about factors
   above.
4. Docs, and tests for each limit and each refusal.

## Left out

- A built-in SMS provider. Voice calls. WhatsApp.
- Phone numbers on registration. A person registers with an email and adds a number later.
- The CMS. It keeps email, passwords, links, passkeys and authenticators until a site asks
  for phone codes.
