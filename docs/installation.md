---
title: "Installation & Setup"
description: "Create a Cossack project with the cossack command, or set one up by hand."
---

# Installation & Setup

You need Node.js 22.19 or later. Node.js 24 is recommended.

## Create a project

```sh
npx cossack create my-app
```

The command asks where the app will run and what it should include, such as a database, sign-in or a dashboard. Then start it:

```sh
cd my-app
pnpm install
pnpm migrate   # only with a database
pnpm dev
```

The docs use pnpm. With npm, write `npm run migrate` and `npx cossack`. The [Tutorial](./tutorial.md) builds a first app step by step.

To use the command everywhere without `npx`, install it with `npm install -g cossack`. Then run `cossack create my-app`.

### Choose where it runs

- `cloudflare` (default): Cloudflare Workers. You need a Cloudflare account to deploy.
- `node`: a Node.js server.

### Create without questions

In a script, or for a coding agent, give the answers as options:

```sh
npx cossack create my-app --adapter=cloudflare --preset=minimal --package-manager=pnpm --yes
```

See the [CLI reference](./cossack-cli.md) for the presets and features.

### Before you deploy

On Cloudflare, set `APP_URL` in `cloudflare.config.ts` to the URL of your app. The deployment stops if it is still `https://example.com`. See [Deployment](./deployment.md).

## Manual installation

You can also add the packages and the files yourself. These steps make the smallest app for Cloudflare Workers. For Node.js, use the entry file in [Server Adapters](./adapters.md#nodejs).

### 1. Add the packages

Make an empty folder for the app and open a terminal in it.
Allow the two packages that need an install script, in `pnpm-workspace.yaml`:

```yaml
allowBuilds:
  esbuild: true
  workerd: true
```

Then:

```sh
pnpm init
pnpm add cossack @cossackframework/core @cossackframework/framework @cossackframework/renderer hono@^4.13.26
pnpm add -D typescript vite@~8.1.7 cf@^1.3.0 @cloudflare/vite-plugin@^2.2.3 tailwindcss @tailwindcss/vite @types/node @cossackframework/typescript-plugin
```

Keep the version ranges: except for `hono`, Cossack does not work yet with the next major version of these packages. In `package.json`, set the module type, the runtime and the scripts:

```json
{
  "type": "module",
  "cossack": { "runtime": "cloudflare", "features": [] },
  "scripts": {
    "dev": "vite dev",
    "build": "vite build",
    "deploy": "cossack deploy"
  }
}
```

### 2. Add the configuration

`vite.config.ts`:

```ts
import { cossackApp } from 'cossack/vite';

export default cossackApp();
```

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "strict": true,
    "skipLibCheck": true,
    "types": ["vite/client", "node"],
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true,
    "paths": {
      "@/*": ["./src/*"],
      "virtual:cossack-routes": ["./.cossack/routes.ts"]
    },
    "plugins": [{ "name": "@cossackframework/typescript-plugin" }]
  },
  "include": ["src/**/*.ts", ".cossack/config.d.ts", ".cloudflare/types/index.d.ts"]
}
```

`cloudflare.config.ts`:

```ts
import { bindings, defineConfig, exports } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig(({ mode }) => ({
  worker: {
    name: 'my-app',
    entrypoint,
    compatibilityDate: '2026-06-06',
    compatibilityFlags: ['nodejs_als', 'enable_request_signal'],
    assets: { runWorkerFirst: ['/*', '!/assets/*'], htmlHandling: 'drop-trailing-slash' },
    env: {
      ASSETS: bindings.assets(),
      APP_SECRET: bindings.secret(),
      APP_URL: bindings.text(mode === 'development' ? 'http://localhost:5173' : 'https://example.com'),
    },
    exports: {
      SseDurableObject: exports.durableObject({ storage: 'sqlite' }),
      AppDurableObject: exports.durableObject({ storage: 'sqlite' }),
    },
  },
}));
```

`.dev.vars` holds the secrets for local development. Put your own random text of 32 characters or more in `APP_SECRET`, and add `.dev.vars` and `.cloudflare/` to `.gitignore`:

```sh
APP_SECRET=replace-this-with-a-long-random-text
```

### 3. Add the app

`src/root.ts` is the HTML around every page:

```ts
export const template = `
<!doctype html>
<html lang="{{ cossackLang }}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    {{ cossackScripts }}
  </head>
  <body>{{ cossackBody }}</body>
</html>
`;
```

`src/App.ts` wraps every page:

```ts
import { Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ transport: 'http' })
export default class App extends Cossack {
  render() {
    return html`${this.children}`;
  }
}
```

`src/index.ts` starts the app on the server:

```ts
import { createApp } from '@cossackframework/framework/router';
import { AppDurableObject } from '@cossackframework/framework/DurableObject';
import { SseDurableObject } from '@cossackframework/framework/SseDurableObject';
import { App } from './App';
import { template } from './root';

const app = createApp({ AppComponent: App, htmlTemplate: template });

export { AppDurableObject, SseDurableObject };
export default { fetch: app.fetch };
```

`src/client/entry-client.ts` starts it in the browser:

```ts
import { createClientApp } from '@cossackframework/framework/client/app';
import { App } from '../App';

createClientApp({ container: '#root', AppComponent: App });
```

`src/pages/index.ts` is the first page:

```ts
import { Cossack, Page, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ transport: 'http' })
export default class HomePage extends Cossack {
  @State() count = 0;

  increment() {
    this.count++;
  }

  render() {
    return html`<h1>Hello</h1><button @click=${this.increment}>Count: ${this.count}</button>`;
  }
}
```

### 4. Start it

```sh
pnpm dev
```

Next, read about [the project structure](./project-structure.md) and [pages](./pages.md).
