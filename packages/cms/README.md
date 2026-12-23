# @cossackframework/cms

An open-source CMS on RomeDB for Cossack applications. It has collections, blocks, rich text, media, menus, themes, plugins, forms, comments, co-editing, translations, multisite and a management API. It runs on Cloudflare Workers with RomeDB Cloud, and on Node.js with a RomeDB file or service.

```bash
cossack add cms
```

The pages, the dashboard and the default theme are served from this package, so a package update also updates them. Your project keeps `src/cms.config.ts` and your own plugins.

You can create collections in the dashboard or declare them in code:

```ts
import { field, type CollectionDefinition } from '@cossackframework/cms';

export const products: CollectionDefinition = {
  name: 'products',
  label: 'Products',
  singular: 'Product',
  path: 'shop',
  taxonomies: ['tags'],
  features: { content: { blocks: ['core/heading', 'core/paragraph', 'core/image'] }, featuredImage: true },
  fields: {
    price: field.number({ required: true, min: 0 }),
  },
};
```

| Entry | Use |
| --- | --- |
| `@cossackframework/cms` | Fields, collections, blocks, hooks, permissions and theme types. Safe in the browser. |
| `@cossackframework/cms/server` | `createCMS`, repositories and services. Server only. |
| `@cossackframework/cms/storage/cloudflare`, `/storage/node` | Storage for `src/cms.config.ts`. |

## Documentation

- [Overview](../../docs/cms/index.md)
- [Plugins](../../docs/cms/plugins.md), [manifest](../../docs/cms/manifest.md) and [hooks](../../docs/cms/hooks.md)
- [Themes](../../docs/cms/themes.md) and [menus](../../docs/cms/menus.md)
- [Settings](../../docs/cms/settings.md) and [languages](../../docs/cms/languages.md)
- [Management API, CLI and MCP](../../docs/cms/api.md)

`cossack docs --package @cossackframework/cms` prints guides on resources, repositories, collections and blocks.

To work on the CMS itself, see [`app/README.md`](app/README.md).
