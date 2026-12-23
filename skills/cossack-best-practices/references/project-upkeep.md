# Project upkeep

## Vite

Do not add the framework's plugins by hand. The preset reads `package.json#cossack` and adds them:

```ts
import { cossackApp } from 'cossack/vite';
export default cossackApp({ /* options */ });
```

See `docs/vite-plugins.md`.

## Type checks

Run `cossack typecheck`, not `tsc`. It writes the generated types first.

## Upgrades

```bash
cossack upgrade --dry-run             # show the plan
cossack upgrade                       # update Cossack packages, merge ejected files and plugins
cossack upgrade --conflicts=markers   # write conflict markers
```

If the build stops with `COSSACK_PACKAGE_HOST_OUTDATED`, make the listed changes in the project. See `docs/upgrading.md`.

## Change a served file

```bash
cossack eject dashboard /auth/login   # copy a served page into src/
cossack eject --diff <path>           # compare with the package
cossack eject --restore <path>        # use the file of the package again
```

You can eject pages, layouts, loading states, configuration files and whole plugins.
