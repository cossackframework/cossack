---
title: 'Multisite'
description: 'Run many CMS sites from one application, with one database per site and shared accounts.'
---

# Multisite

One CMS application can run many sites. Each site has its own database, domains, content, settings and members. The first site is the main site, and its database also holds the list of sites and the shared accounts.

| Role or account | Meaning |
| --- | --- |
| Network account | Signs in on the network host and can be a member of many sites. |
| Site account | Belongs to one added site and signs in on that site. |
| Network admin | A network account with full access to every site. The account that ran the setup is one. |

## Turn it on

1. Set `APP_URL` to the address of the network, such as `https://example.com`.
2. Give the added sites a place for their databases:

   | Main database | Added sites |
   | --- | --- |
   | A file on Node (the default) | Files next to it. You set nothing. |
   | A URL (`romedb serve` or RomeDB Cloud) | Set `ROMEDB_SITES_URL` to the organization URL, and `ROMEDB_SITES_TOKEN` to an organization key with the `manage` and `query` scopes. |
   | A local URL with `pnpm dev` | `pnpm dev` starts the service for you. |

3. On the main site, open Settings → Network and turn on *Run a network of sites*.

If you turn the network off, the added sites answer 404. Their data stays.

## Addresses

A site answers on a subdomain, such as `blog.example.com`, or on its own domain. Point a wildcard DNS record (`*.example.com`) at the application. On Cloudflare, also add a wildcard route. For customers' own domains, use Cloudflare for SaaS.

- A host that no site uses gets a 404.
- A site has one primary domain. Its other domains redirect there.
- A new domain shows *Waiting for DNS* until the network can reach the site on it over HTTPS.
- Sites in a subdirectory (`example.com/blog`) are not supported.

In development, open the main site on the host of `APP_URL`, such as `http://localhost:5173`.

## Accounts

Site accounts sign in with the form of their own site. They cannot use passkeys or OAuth. Network accounts sign in on the network host. The sign-in page of each site links there with *Network account? Sign in on …*.

- When you sign out of a site with a network account, you sign out of the network and of all its sites.
- Users → New user on an added site creates a site account. A network admin adds network accounts under Network → Sites or Network → Users.
- The user managers of a site can change its site accounts. For a network account they can only change the roles or remove it from the site.
- If a site allows registration, a visitor who registers there gets a site account.

A network admin can convert an account on the page of the site. The member keeps the ID, roles, content and password, but loses passkeys and sessions. A network account can become a site account only if it belongs to that one site and is not a network admin. A site account can become a network account only if no network account has its email.

## The network dashboard

Network admins open `/dashboard/network` on the network host:

| Page | Use |
| --- | --- |
| Sites | Add, edit, archive, restore and delete sites. Change domains and members. |
| Users | Network accounts, their sites and network admins. |
| Plugins | The state of each plugin on all sites. |
| Themes | The themes that sites can choose. |
| Updates | Apply database changes to the sites after a deploy. A site also applies them when it next loads. |

Settings → Network has the name and domain of the network, what a new site starts with, registration and exports. Members of several sites see My sites in the dashboard.

| Site state | Visitors | Members |
| --- | --- | --- |
| Active | See the site | Use the dashboard |
| Archived | Get a 503 | Can open the dashboard |
| Deleted | Get a 404 | No access |

A network admin can restore a deleted site for 30 days. After that, its media and database are deleted. You cannot archive or delete the main site.

## Plugins

All sites run the same plugin code. Network → Plugins sets a state for each plugin:

| State | Effect |
| --- | --- |
| Network active | Runs on every site with the grants of the network admin. |
| Available (the default) | The admins of each site grant or disable it. |
| Hidden | Does not run on any site. Its data stays. |

If an update of a plugin asks for more grants, it is inactive until a network admin approves it again.

## People register a site

Turn on *People can register a site* under Settings → Network. Visitors can then create a site at `/auth/register-site` and become its administrator. The email must be confirmed. The limits are 10 registrations per hour from one address and three sites per day for each account.

In code, use `network.registerSite({ name, host, language? }, { principal })`.

## Create a site in code

```ts
import { networkFor } from '@cossackframework/cms/app/cms/index';

const network = networkFor(env);
const site = await network.createSite(
    { name: 'Blog', host: 'blog.example.com', admin: accountId, starter: true },
    { principal }, // a network admin
);
```

If it fails, call it again with the same input. It continues after the last step that finished. Plugins on the new site then get [`cms.site.created`](/docs/cms/hooks.md#sites).

## Export a site

Tools → Export downloads the site. By default, an admin of an added site requests an export, and a network admin approves it. The download then works for 7 days. Change this under Settings → Network → Site exports. Network admins can always download from the page of the site.

| Format | Use |
| --- | --- |
| JSON | Import into another install. It has no password hashes. |
| Database file (`.romedb`) | Open directly as the database of a new install, also for sites that are too large to import. |

The addresses are `GET /api/cms/site-export` for the current site and `GET /api/cms/network/sites/<id>/export` for network admins. Add `?format=romedb` for the database file.

Keep the database file private, because it contains password hashes. For the main site, it also contains every network account, so only network admins can download it.

Both formats leave out sessions, second factors, application passwords and media files. Copy the media storage separately. The files of an added site are under `sites/<id>/`. The database file also leaves out webhooks.

In code, use `siteExport(host.db, { site })` from `@cossackframework/cms/server`.

## Import a site

- On a new install, open `/auth/setup` and choose *Moving a site here? Start from its export*.
- On a network, add a site without starter content. Its page under Network → Sites then shows *Import an export*.

After the import:

- Webhooks are off and have new secrets.
- Site accounts have no password. They set one with *Forgot password*.
- Tables of plugins that are not installed are left out.

If an import stops, start it again. On Workers, the CPU limit of a request limits how large an import can be. An export from a newer CMS does not import, so update first. In code, use `siteImport(host, stream)`.

## Move a site to its own install

1. Download the database file and point `ROMEDB_URL` at it, or import the JSON export into a new install.
2. Copy the media files.
3. Open `/auth/setup`. Under *Take over this site*, enter the setup code, the email of an administrator of the site and a new password.

This administrator becomes the network admin of the new install. Members with a network account get an account without a password. Site accounts keep their password only with the database file.

## Limits

- On Node, one process owns the database files. To open them in another process, such as RomeDB Studio, use `romedb serve`.
- Scheduled maintenance visits the sites in turn, for up to 20 seconds in each run. With many sites, scheduled work on a site without visitors can take several runs.
- The state of a plugin or a setting can take 30 seconds to change in other processes.
