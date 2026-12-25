---
title: 'Localization'
description: 'Translate your app with the __() helper, placeholders, plural forms and runtime locale switching.'
---

# Localization

Translations are JSON files in `src/lang`, one per language. The global `__()` helper returns the text for the current locale.

```sh
pnpm exec cossack lang publish     # creates src/lang/en.json
pnpm exec cossack lang add es      # creates src/lang/es.json with empty values
```

```json
{
  "welcome": "Welcome to :name",
  "apples": "You have :count apple|You have :count apples",
  "I love programming.": "I love programming."
}
```

```ts
render() {
  return html`<h1>${__('welcome', { name: 'Cossack' })}</h1>`;
}
```

A key can be a short name or the full text in the default language. If the current locale does not have the key, `__()` uses the default locale, and then the key itself.

## Choose the locale

The server uses the first locale that it finds:

1. The `cossack_locale` cookie, which `setLocale()` writes
2. The `Accept-Language` header, if `autoDetectBrowser` is on
3. `APP_LOCALE`, in `env` of `cloudflare.config.ts` or in `.env` on Node.js (default: `en`)

Browser detection is off by default, because the same URL then has different content for each visitor, which affects caches and search engines. To turn it on:

```ts
// src/index.ts
const app = createApp({
  AppComponent: App,
  htmlTemplate: template,
  i18n: { autoDetectBrowser: true },
});
```

### Switch in the browser

```ts
import { setLocale } from '@cossackframework/core';

await setLocale('es');
await setLocale('AUTO:BROWSER'); // the language of the browser
```

`setLocale()` loads the catalog and saves the choice in the cookie. It throws for a locale without a catalog, and on the server. It sends a `localechange` event on `window` with `detail.locale`, or `localeerror` with `detail.error` if the catalog did not load.

### Set the locale of a page

To render a page in the language of its content, call `setRequestLocale()` on the server before the page renders. The cookie does not change.

```ts
import { defineServerMiddleware, setRequestLocale } from '@cossackframework/core';

export const contentLanguage = defineServerMiddleware(async (c, next) => {
  if (c.req.path.startsWith('/fr/')) setRequestLocale('fr');
  await next();
});
```

### `<html lang>`

Cossack sets `<html lang>` for you. If you have your own [HTML template](/docs/customizing-html-template.md), write `<html lang="{{ cossackLang }}">`.

## Placeholders

The case of the placeholder sets the case of the value:

| Placeholder | Value | Output |
|-------------|--------------|--------------|
| `:name` | `john` | `john` |
| `:Name` | `john` | `John` |
| `:NAME` | `john` | `JOHN` |

## Plural forms

Separate the forms with `|` and pass a number as `count`:

```ts
__('apples', { count: 1 })  // "You have 1 apple"
__('apples', { count: 5 })  // "You have 5 apples"
```

`Intl.PluralRules` selects the form for the language:

| Forms | Categories | Examples |
|-------|--------------------------|----------------------|
| 2 | one, other | English, Spanish |
| 3 | one, few, other | Polish, Russian (the last form also covers `many`) |
| 4 | one, few, many, other | Russian, Ukrainian |
| 6 | zero, one, two, few, many, other | Arabic |

## Plugin catalogs and language packs

A plugin has its own catalogs. The key `title` in `src/plugins/support-desk/lang/en.json` is `__('support-desk::title')`. They apply only to locales that the application already has.

A language pack is a plugin that adds a language to the application or to other plugins:

| File | Translates |
| --- | --- |
| `src/plugins/<pack>/translations/<locale>.json` | The keys of the application |
| `src/plugins/<pack>/translations/<locale>/<plugin>.json` | The keys of a plugin |

The files in `src/lang` win over packs, and packs win over the catalogs of the plugin itself.

## Functions

These come from `@cossackframework/core`. `__`, `setLocale`, `getLocale` and `isLocale` are also globals.

| Name | Description |
|---|---|
| `__(key, params?)` | Translates a key |
| `setLocale(locale)` | Switches the locale in the browser |
| `setRequestLocale(locale)` | Sets the locale of the current request on the server |
| `getLocale()`, `getDefaultLocale()` | The current and the default locale |
| `getSupportedLocales()`, `isLocale(locale)` | The locales that have a catalog |
| `registerLocale(locale, messages)` | Adds a catalog from code |
| `detectBrowserLocale(header, supported, fallback?)` | Finds the best match for an `Accept-Language` header |

## Check translations before building

| Command | Description |
|---|---|
| `cossack lang publish` | Creates the default catalog. `--locale=<code>` selects another language |
| `cossack lang add <locale>` | Creates a catalog with the keys of the default one and empty values |
| `cossack lang check` | Fails for missing keys, empty texts, wrong placeholders and wrong plural forms |
| `cossack lang extract` | Lists the keys that the source code uses |
| `cossack lang types` | Checks the catalogs, then writes types to `.cossack/translations.d.ts` |

If your default locale is not `en`, add `--locale=<code>` to `check`, `extract` and `types`. `publish`, `add` and `types` accept `--force` and `--dry-run`.

The commands read only literal keys. A key in a variable, such as `__(key)`, gives a warning, and you must check it yourself.

## Generate translation types

After `cossack lang types`, TypeScript rejects unknown keys and missing parameters. Include the file in `tsconfig.json`, and run the command again when the catalogs change:

```json
{
  "include": ["src", ".cossack/**/*.d.ts"]
}
```
