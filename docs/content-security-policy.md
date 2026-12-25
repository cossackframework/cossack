---
title: "Content Security Policy"
description: "Let the browser run only the scripts of your application."
---

# Content Security Policy

A Content Security Policy (CSP) is a response header. It stops scripts that an attacker puts into a page. Add it in `src/bootstrap/middlewares.ts` with the middleware of Hono:

```ts
import type { MiddlewareHandler } from 'hono';
import { NONCE, secureHeaders } from 'hono/secure-headers';

const middlewares: MiddlewareHandler[] = [
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", NONCE],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
    },
  }),
];

export default middlewares;
```

`NONCE` is a new random value for each request. Cossack puts it on the client script and on the scripts from `head()`. The page state needs no nonce, because it is JSON and not a script.

## Your own inline scripts

In `src/root.ts`, write the nonce yourself. New projects already have it:

```html
<script nonce="{{ cossackNonce }}">/* … */</script>
```

## Limits

- **Static pages** have no nonce, because they are built once. Move their inline scripts to a file in `public/` and load it with `<script src="/theme.js"></script>`.
- **Styles** need `'unsafe-inline'`. The browser adds the styles of components while the page runs.
- `secureHeaders()` also sets other headers, such as `X-Frame-Options`. See the [Hono documentation](https://hono.dev/docs/middleware/builtin/secure-headers).
- Add the addresses of other services, such as Turnstile or an image host, to the policy.
- In development, Vite adds inline scripts without a nonce. Test the policy with a production build.
