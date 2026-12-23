# CMS Updates

User guide: [updates](../docs/cms/updates.md), with the configuration, the hook's request and the GitHub workflow. Code: `packages/cms/src/updates.ts`, `packages/cms/app/src/cms/updates.ts`, the page `tools/updates`, and `packages/scaffold/template/.github/workflows/cossack-update.yml`.

A running site cannot update itself: on Workers its code is a deployed bundle, and on Node a rebuild needs the source. So the dashboard's button only asks the project's pipeline to run `cossack upgrade`.

## Decisions

- The check runs once a day in maintenance, never while a page renders. It sends the installed version and the channel and stores the answer in settings. A failed check keeps the last answer.
- The server only informs. Code always comes from the package registry through the project's lockfile. The CMS accepts a `latest` only if it is a valid version newer than its own.
- The version to install is the stored one. The browser cannot name another. If the server's `minimumFrom` is newer than the installed version, the button refuses.
- The hook's URL and token are environment values, never in the database or the browser. The request has the shape of GitHub's `repository_dispatch`, so other pipelines can accept it too. Without a hook the page shows the command.
- Permission: `cms:updates`, on the main site only. In a network only network administrators, because all sites share the code. The request is written to the activity log.
- One request at a time. It clears when the running version reaches the requested one, or after 24 hours.
- A backup is the person's task. An older build refuses a newer database, so the button needs a ticked confirmation. An export streams to the browser, and the server keeps no copy.
- Conflicts always open a pull request, also when the workflow is set to push.

The update server is a Worker in its own private repository. A release is announced there by hand, after the packages are on npm.
