---
title: 'CMS Settings'
description: 'Read and write site settings, declare plugin settings, and transfer settings as JSON.'
---

# CMS Settings

A setting has a key `<group>.<field>`, such as `general.siteTitle`, and a type that the CMS checks on every write.

```ts
const cms = c.get('cms');
const title = await cms.settings.get('general.siteTitle');
const all = await cms.settings.all(); // every setting, with defaults
await cms.settings.update('general', { siteTitle: 'Acme' }, { principal });
```

- `update` changes only the fields that you give. The principal needs the permission of the group, which is `cms:settings` by default.
- An unknown field or a wrong value fails with `CMS_VALIDATION`, and `error.fields` names the problems. Nothing is written.
- A change can take 30 seconds to reach other processes.
- Do not send the result of `all()` to the browser. It ignores permissions.

## Built-in groups

The groups are `general`, `interface`, `media`, `email`, `appearance`, `dashboard`, `cache`, `analytics`, `writing`, `reading`, `discussion`, `seo`, `crawlers`, `indexnow` and `languages`. The type `SiteSettings` lists every key. The most important ones:

| Key | Use |
| --- | --- |
| `general.usersCanRegister`, `general.defaultRole` | Open registration, and the role of new accounts. |
| `general.verifyEmail`, `general.approveRegistrations` | Confirm the email, or approve accounts under Users → Registrations. |
| `general.maintenance` | `off`, `maintenance` or `soon`. Visitors get a 503 page. Users with dashboard access see the site. |
| `reading.notFoundPage` | A page to show for missing addresses. |
| `discussion.enabled` | Turns comments on or off for the whole site. Stored comments stay. |
| `email.accentColor`, `email.logo`, `email.footer` | The look of emails. |
| `analytics.cloudflareToken`, `analytics.googleMeasurementId` | Adds the analytics script to the pages of visitors. |
| `cache.hold` | How long a [cache](/docs/cms/cache.md) can hold a page. |

## Two-step sign-in

Settings → General → Require two-step sign-in applies to everyone who can use the dashboard, or only to the roles in `general.twoFactorRoles`. These users must add an authenticator app or a passkey. In code, use `twoFactorRequired(principal, { required, roles })`.

## Sign-in links and invitations

- *Email me a sign-in link* on the sign-in page sends a link that works once, for 15 minutes.
- Users → New user can send an invitation instead of setting a password. The link works for seven days.

Both need a mail sender and `APP_URL`.

## The dashboard menu

Under Appearance → Dashboard menu, you can hide and reorder the items of the sidebar and add links. This does not change permissions. The setting is `dashboard.menu`: `{ order: string[], hidden: string[], links: { id, label, href, icon? }[] }`.

The icon style and the colors of the dashboard are under Settings → Interface.

## Site icon, app icon and logo

| Key | Use |
| --- | --- |
| `general.favicon` | Browser tabs. An SVG or a square PNG. |
| `general.appIcon` | Home screens. A square PNG of at least 512 pixels. |
| `general.logo` | The site header, the sign-in pages and the dashboard. |
| `seo.logo` | Search engines. A square image. |

In a theme, use `helpers.logo()`. It returns null if the site has no logo:

```ts
html`<a href=${site.homeUrl}>${helpers.logo({ class: 'h-10 w-auto' }) ?? site.title}</a>`
```

## Plugin settings

Declare `settings` in the plugin manifest. The CMS creates the form under Settings → Plugins, checks the values and requires `cms:settings`.

```json
{
  "settings": {
    "label": "Newsletter",
    "description": "Control newsletter delivery.",
    "sections": [{ "id": "delivery", "label": "Delivery" }],
    "fields": {
      "enabled": {
        "kind": "boolean", "label": "Enable delivery", "default": false,
        "section": "delivery"
      },
      "senderName": {
        "kind": "string", "label": "Sender name", "default": "", "max": 120,
        "section": "delivery"
      },
      "accentColor": {
        "kind": "string", "control": "color", "label": "Accent color", "default": "#336699"
      },
      "brandAsset": {
        "kind": "string", "control": "file", "fileKinds": ["image"],
        "label": "Brand asset", "default": ""
      }
    }
  }
}
```

| Property | Rule |
| --- | --- |
| `fields` | 1 to 128 fields of the kinds `string`, `text`, `boolean`, `integer`, `number` and `enum`. Lists and nested values are not supported. |
| `sections` | Up to 32, each `{ id, label, description? }`. They only arrange the form. |
| Field options | `label`, `description`, `section`, `required`, `nullable`, `default`, `min`, `max`, `pattern`, and `values` and `choices` for an enum. |
| `control: "color"` | A color as `#RGB`, `#RGBA`, `#RRGGBB` or `#RRGGBBAA`. |
| `control: "file"` | A URL, or a file from the media library. `fileKinds` filters the library (`image`, `video`, `audio`, `document`, `archive`), but it does not check a URL that someone pastes. |

A label has at most 120 characters, and a description 2,000. The key of a stored value is `plugin:<name>.<field>`.

Read the values in a handler:

```ts
import type { PluginContext } from '@cossackframework/cms/server';

export function register(context: PluginContext) {
  context.commands.add('delivery-status', async () => ({
    enabled: await context.settings.get('enabled'),
    settings: await context.settings.all(),
  }));
}
```

A plugin can read only its own settings and cannot write them. You can change the settings of a disabled plugin, and they stay when you disable it. The [options of a theme](/docs/cms/themes.md#the-manifest) are separate, under Appearance → Customize.

## Declaring a group

In code, add a group to `settings` in the `options` of `src/cms.config.ts`:

```ts
import { field, type SettingsGroup } from '@cossackframework/cms';

export const shop: SettingsGroup = {
  id: 'shop',
  label: 'Shop',
  fields: {
    currency: { ...field.enum(['usd', 'eur'], { default: 'usd', label: 'Currency' }), choices: { usd: 'US dollar', eur: 'Euro' } },
    logo: { ...field.string({ max: 2000, default: '', label: 'Invoice logo' }), source: 'media' },
  },
};
```

| Property | Use |
| --- | --- |
| `choices` | Labels of enum values. |
| `source` | Fills the choices: `roles`, `pages`, `categories`, `timezones` or `media`. |
| `control` | `color`, `file` or `checklist`. A checklist stores the checked values with commas. Read it with `settingRoles(value)`. |
| `permission` | Who can change the group. |
| `parent` | Shows the group below another group. |
| `json` | With true, the group is part of the JSON document below. |

## JSON editing, import and export

The code icon on the Settings page opens all settings as JSON. You can also export and import this file, or use `cossack cms settings export` and `import`.

```json
{
  "general": {
    "siteTitle": "Acme"
  },
  "plugin:newsletter": {
    "enabled": true,
    "senderName": "Acme updates"
  }
}
```

- Either all changes are saved or none.
- A key that you leave out keeps its value.
- Unknown keys, duplicate keys, comments and lists are errors.
- A document has at most 2,048 fields and 48 KiB.
- Appearance, theme options, Languages and Permalinks are not included.
- IDs of pages, roles, categories and media are not changed when you import into another site.

In server code:

```ts
import { parseSettingsDocument } from '@cossackframework/cms';

const context = { principal: c.get('principal') };
const patch = parseSettingsDocument(jsonText);
cms.settings.validateDocument(patch, context); // no write
await cms.settings.applyDocument(patch, context);
const exported = await cms.settings.exportDocument(context);
```

`cms.settings.catalog(context)` returns the groups that the user can edit, `cms.settings.snapshot(context)` their values, and `settingsJsonSchema(groups)` a JSON Schema.
