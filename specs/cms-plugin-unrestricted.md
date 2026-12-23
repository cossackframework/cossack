# Unrestricted Plugins

A plugin can ask for full access with `permissions.unrestricted: true`. User guide: [unrestricted access](../docs/cms/plugins.md#unrestricted-access).

- One permission and one door. The grant is `capability:unrestricted`. `context.unrestricted()` returns `{ db, host, env }`, which is easy to find in a review. The grant also lifts every other limit.
- Installing is the real gate. A plugin's module and `register()` run when the application starts, granted or not. So `cossack add plugin` and `cossack plugins upgrade` need a separate yes (`--allow-unrestricted`), which `--yes` and `--force` do not give. `.cossack/plugins.json` records it.
- Granting needs its own confirmation (`{ unrestricted: true }`). Without it the host answers `CMS_CONFLICT`. Bulk actions and default plugins never pass it.
- Only a network administrator grants it, because `env` reaches every site.
- The policy lint passes the source and reports `COSSACK_PLUGIN_UNRESTRICTED` as a warning.
- The grant is written to the activity log. A site import removes it.
- The lint is not a sandbox. It checks honest code. Do not call a plugin that runs in the application safe. Only [isolation](cms-plugin-isolation.md) enforces limits.
