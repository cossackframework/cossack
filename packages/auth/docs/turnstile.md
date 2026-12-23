# Turnstile server verification

`createTurnstileVerifier` checks a Cloudflare Turnstile token on the server. It
runs on Workers and Node.js. For the browser part, see the
[widget guide](../../ui/docs/turnstile.md).

```ts
import { validateObject } from '@cossackframework/core';
import { createTurnstileVerifier } from '@cossackframework/auth/turnstile';

const verifier = createTurnstileVerifier({
  secret: privateConfig.turnstileSecret,
  expectedHostname: 'forms.example.com',
  expectedAction: 'contact',
});

async function submitContact(request: Request) {
  const form = await request.formData();
  const checked = await validateObject({ message: form.get('message') }, {
    message: { required: true, maxLength: 2000 },
  });
  if (!checked.valid || typeof checked.data.message !== 'string') {
    return new Response('Invalid submission', { status: 400 });
  }
  const verification = await verifier.verify({ token: form.get('cf-turnstile-response') });
  if (!verification.success) return new Response('Verification required', { status: 400 });
  await saveContactMessage(checked.data.message);
  return new Response('Accepted');
}
```

Verify before you write. Turnstile does not replace authentication, authorization
or rate limits. Never trust a success value that the browser sends, and never
send the secret to the browser.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `secret` | required | The secret key |
| `expectedHostname` | required | The hostname of the form. Do not take it from the request. |
| `expectedAction` | required | The `action` of the widget |
| `timeoutMs` | 5000 | Time limit for all attempts, 1 to 15000 |
| `retries` | 0 | More attempts after a network error, HTTP 429 or 5xx, or `internal-error`: 0 to 2 |
| `fetch` | global `fetch` | Replace it in tests |

Invalid options throw `TurnstileConfigurationError`.

## Result

`verify({ token, remoteIP })` returns `{ success: true }` or
`{ success: false, code, retryable }`. Set `remoteIP` only from a source that you
trust, not from a forwarded header.

| Code | Meaning |
| --- | --- |
| `COSSACK_TURNSTILE_TOKEN_MISSING`, `COSSACK_TURNSTILE_TOKEN_INVALID` | The token is empty or malformed |
| `COSSACK_TURNSTILE_REJECTED` | Cloudflare rejected the token |
| `COSSACK_TURNSTILE_EXPIRED_OR_REUSED` | A token works once, for five minutes. Reset the widget. |
| `COSSACK_TURNSTILE_CONTEXT_MISMATCH` | Wrong hostname or action |
| `COSSACK_TURNSTILE_UNAVAILABLE`, `COSSACK_TURNSTILE_TIMEOUT`, `COSSACK_TURNSTILE_RESPONSE_INVALID` | Cloudflare did not give a usable answer |

After each failure, get a new token from the widget before the next submission.

## Tests

Pass a `fetch` that returns a Siteverify response with the expected hostname and
action. Or use the [Cloudflare test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/):

| Key | Value |
| --- | --- |
| Sitekey that always passes | `1x00000000000000000000AA` |
| Secret that always passes | `1x0000000000000000000000000000000AA` |
| Secret that reports a used token | `3x0000000000000000000000000000000AA` |

Production secrets reject the tokens of test sitekeys.
