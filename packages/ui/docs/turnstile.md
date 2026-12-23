# Turnstile

`Turnstile` shows the Cloudflare bot check inside your form:

```ts
html`<${Turnstile}
  id="contact-verification"
  siteKey="1x00000000000000000000AA"
  action="contact"
  resetKey=${this.challengeVersion}
  onTokenChange=${(token: string) => this.form.setFieldValue('turnstileToken', token)}
/>`
```

The browser result proves nothing. [Verify the token on the server](../../auth/docs/turnstile.md)
before you change data. Never pass the secret key to a component, and never log tokens.

A native form sends the token in the hidden field `cf-turnstile-response`. For an
RPC form, copy the value of `onTokenChange` into the form.

| Prop | Description |
| --- | --- |
| `id` | Required, unique on the page |
| `siteKey` | Required, public |
| `action` | 1 to 32 letters, digits, `_` or `-`. The server must expect the same value. |
| `resetKey` | Change it after each submission, because a token works once |
| `onTokenChange(token)` | Receives an empty string on reset, expiry and error |
| `onSuccess(token)`, `onExpired()`, `onError(error)` | `error.code` is a fixed code. `providerCode` is Cloudflare's number, if there is one. |
| `responseFieldName` | Name of the hidden field |
| `label` | Name of the group for screen readers, `Bot protection` by default |
| `theme` | `auto`, `light` or `dark` |
| `size` | `normal`, `compact` or `flexible` |
| `language` | Cloudflare language code |
| `loadClient` | Replaces the Cloudflare script in tests |

`reset()` starts a new check. After an error or expiry, the component shows a retry button.

If you use a Content Security Policy, follow the
[Cloudflare guidance](https://developers.cloudflare.com/turnstile/reference/content-security-policy/).

Test sitekeys work on localhost: `1x00000000000000000000AA` always passes,
`2x00000000000000000000AB` always fails and `3x00000000000000000000FF` requires a click.
Use them with the matching [test secrets](../../auth/docs/turnstile.md#tests).
