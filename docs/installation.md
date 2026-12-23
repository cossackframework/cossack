---
title: "Installation & Setup"
description: "Create a Cossack project with the Cossack CLI."
---

# Installation & Setup

You need Node.js 22.12 or later. Node.js 24 is recommended.

```sh
pnpm dlx cossack create my-app --adapter=cloudflare --preset=minimal --package-manager=pnpm --yes
cd my-app
pnpm install
pnpm dev
```

Choose the adapter for the place where the app runs:

- `cloudflare` (default): Cloudflare Workers. You need a Cloudflare account to deploy.
- `node`: a Node.js server.

See the [CLI reference](./cossack-cli.md) for the presets and features.

Before you deploy to Cloudflare, set `vars.APP_URL` in `wrangler.jsonc` to the URL of your app. The deployment stops if it is still `https://example.com`. See [Deployment](./deployment.md).
