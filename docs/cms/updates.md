---
title: 'Updates'
description: 'Update the CMS from the command line or with the Update button in the dashboard.'
---

# Updates

The CMS is a package of your project. To update it, run this command in the project, then build and deploy:

```bash
pnpm cossack upgrade
```

Before an update, make a backup under Tools → Export or copy the database. An update can change the database, and an older version cannot open it afterward. To go back, restore the backup together with the old code. See [Upgrading](/docs/upgrading.md).

## The update notice

Tools → Updates shows when a new version is available. Users need the `cms:updates` permission. In a network, only network admins see it.

The site asks an update server once a day. It sends only the installed version and the channel. Change this in `src/cms.config.ts`:

```ts
export const options: CmsProjectConfig = {
    updates: {
        check: true,                               // false: no request
        url: 'https://cms.cossack.dev/update',
        channel: 'latest',
    },
};
```

To run your own server, answer `GET <url>?version=<installed>&channel=<channel>` with `{ "latest": "0.10.0" }`. You can add `published` (an ISO date), `notes` (a link), `security` (true or false), `hostTemplate` and `minimumFrom` (versions).

## The Update button

The button asks your CI pipeline to run the update. It appears when you set these values in the site's environment:

| Name | Value |
| --- | --- |
| `CMS_UPDATE_HOOK_URL` | Where to send the request. |
| `CMS_UPDATE_HOOK_TOKEN` | Sent as `Authorization: Bearer <token>`. |

### With GitHub

`cossack add cms` writes the workflow `.github/workflows/cossack-update.yml`. To connect it:

1. Create a fine-grained personal access token for the repository with Contents: read and write.
2. Set `CMS_UPDATE_HOOK_URL` to `https://api.github.com/repos/<owner>/<repository>/dispatches`.
3. Set `CMS_UPDATE_HOOK_TOKEN` to the token.
4. In the repository settings, allow GitHub Actions to create pull requests.

The workflow runs `cossack upgrade`, builds the project and opens a pull request. To push to the default branch instead, set the repository variable `COSSACK_UPDATE_MODE` to `push`. If there is a conflict or a check fails, it still opens a pull request.

### With another pipeline

The button sends this request to your URL:

```json
{ "event_type": "cossack-update", "client_payload": { "version": "0.10.0" } }
```

Run these commands in the project, then test, commit and deploy:

```bash
pnpm install --frozen-lockfile
pnpm exec cossack upgrade --tag <version> --json
```

If the new version requires a newer version than yours (`minimumFrom`), the button names the version to update to first.
