# Service Providers: not adopted

Cossack has no Laravel-style `register()`/`boot()` layer. Do not add one.

Reasons:

- Workers start cold often, so scanning packages and running boot code at start is expensive. Cossack resolves modules at build time.
- It is a fourth registration mechanism beside the three that exist.

| Provider job | In Cossack |
| --- | --- |
| Container bindings | `@Service()`, layout `services` ([service](service.md)) |
| Global middleware | `src/bootstrap/middlewares.ts` ([middleware](middleware.md)) |
| Routes | `src/pages/`, and mounted packages ([package-routes](package-routes.md)) |
| Setup once per isolate | top level of `src/index.ts` |
| Package integration | `package.json#cossack.packages`, `cossack add`, Vite plugins |

Plugins follow the same rule. Their pages, translations, config and middleware are found at build time, and `virtual:cossack-plugins` lists their manifests and entries. A host such as the CMS calls a plugin's `register(context)` with a context limited to its manifest. There is no global container and no boot order.

Reconsider only if one-time setup outgrows `src/index.ts` and request middleware.
