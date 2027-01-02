# @cossackframework/typescript-plugin

A TypeScript language service plugin for Cossack `html` and `svg` templates. It
shows the diagnostics of `cossack check templates` in the editor, and completes
tags, attributes, `@events`, `.properties` and `?booleans`. TypeScript itself checks
and completes the props of `component()`.

Generated applications include it. To add it to another project:

```bash
pnpm add -D @cossackframework/typescript-plugin
```

```json
{
  "compilerOptions": {
    "plugins": [{ "name": "@cossackframework/typescript-plugin" }]
  }
}
```

VS Code runs its own TypeScript server. Add this to `.vscode/settings.json` so
that it finds the plugin in `node_modules`:

```json
{ "typescript.tsserver.pluginPaths": ["."] }
```

The TypeScript 7 native compiler does not run language service plugins. In CI,
run `cossack check templates`.
