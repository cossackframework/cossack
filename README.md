<br>
<p align="center">
 <a target="_blank" href="https://cossack.dev">
 <img src="https://raw.githubusercontent.com/cossackframework/cossack/master/docs/images/logo.svg" width="400" height="auto" alt="Cossack framework logo" style="max-width: 100%">
 </a>
</p>

<br>

<p align="center">
 <a href="https://github.com/cossackframework/cossack/actions/workflows/e2e-tests.yml">
 <img src="https://github.com/cossackframework/cossack/actions/workflows/e2e-tests.yml/badge.svg">
 </a>
</p>

<br>

<h1 align="center">The Borderless TypeScript Framework</h1>

A full-stack TypeScript framework for real-time web applications on Cloudflare Workers and Node.js. You write client and server logic in the same class.

Think of it like Laravel + Next.js + Phoenix LiveView, in native TypeScript.

## Status

Version 1.0.0 is a release candidate. Test it with your application before you use it in production. See [Versions and Public API](docs/versioning.md).

## Quick Start

```sh
npx cossack create my-app
cd my-app
pnpm install
pnpm dev
```

The CLI asks you to choose a runtime: Cloudflare Workers (the default) or Node.js.

## Example

Client code calls server methods directly, without `fetch()`:

```typescript
import { Cossack, Page, Server, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class Counter extends Cossack {
    @State() count = 0;

    // Runs on the server. Its code is removed from the browser bundle.
    @Server() increment() {
        this.count++;
    }

    render() {
        return html`
            <p>Count: ${this.count}</p>
            <button @click=${this.increment}>+</button>
        `;
    }
}
```

## Features

- File-based routing with nested layouts, middleware and soft navigation
- Server-side rendering, static generation (SSG) and Markdown pages
- HTTP, SSE, WebSockets or Cloudflare Durable Objects, chosen per component
- Optimistic updates, loading UI, error handling and validation
- Services with dependency injection
- Authentication and sessions
- R2 or S3 file storage, and image optimization
- Tailwind, hot reload, and Ctrl+Click to open a component's source

See the [documentation](https://cossack.dev/docs) for all features.

## Contributing

Read the [contribution guide](https://cossack.dev/docs/contributions) and the [Code of Conduct](https://cossack.dev/docs/contributions#code-of-conduct). This is a pnpm monorepo:

```sh
pnpm install
pnpm run build      # Build all packages
pnpm run dev        # Run the framework package with its demo pages
pnpm run typecheck
pnpm run test:unit
pnpm run test:e2e
```

## Security Vulnerabilities

Report a vulnerability through [a private security advisory](https://github.com/cossackframework/cossack/security/advisories/new). Do not open a public issue.

## Credits

- [Vite](https://vite.dev/)
- [Hono](https://hono.dev/)
- [Lit](https://lit.dev/)
- [TypeScript](https://www.typescriptlang.org/)
- [Cloudflare Workers](https://workers.cloudflare.com/)

## License

MIT
