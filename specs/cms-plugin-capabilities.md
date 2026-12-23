# Plugin Capabilities

User guides: [capabilities](../docs/cms/plugins.md#capabilities) and [the manifest](../docs/cms/manifest.md#permissions). Code: `packages/cms/src/server/capabilities.ts`, `schedules.ts` and `packages/cms/src/cron.ts`.

- A capability is a permission. The manifest asks, the administrator grants, and an upgrade that asks for more waits for a new grant. Every plugin context has every member, and each call checks the grant. Nothing is checked at `register()`.
- Files belong to `plugin:<name>` in the media library. The plugin changes only its own.
- Mail goes out as the site. The grant is the only quota.
- Jobs use the outbox. `enqueue` writes a row with the topic `plugin.job` and the run time in `available_at`. A `key` becomes the row's ID, so a job with a key is queued once. The internal action `cms.plugin.job` runs the plugin's handler, so retries are the outbox's.
- Schedules queue jobs. `CmsSchedules.tick()` runs from maintenance. When a row of `cms_schedules` is due, it queues a job with the ID `schedule:<plugin>:<name>:<time>` and moves the row with a conditional update. So two processes never queue one occurrence twice, and missed occurrences become one.
- Users are members, not accounts. A plugin assigns only roles whose every permission is its own. Passwords, status and deletion stay with administrators. Its values are in the user's fields under a `_p_<plugin>` key.
- Cache keys get the prefix `plugin:<name>:`.
- Secrets are bindings that the manifest names, outside the host's reserved names. The policy lint needs a literal name.
- AI and payments come from the application's providers (`createCMS({ ai, payments })`). A payment event reaches plugins from the outbox.
- Realtime is not a capability. A plugin ships its own realtime component, because plugin files are application source.
