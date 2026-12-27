---
title: 'CMS Languages'
description: 'Publish entries in several languages, and translate the dashboard and themes with language packs.'
---

# CMS Languages

Each entry has one language, its `locale`. A translation is a separate entry in the same `translationGroup`, with its own status, slug, schedule, SEO and revisions.

The text of the dashboard and themes is separate. It comes from [language packs](#language-packs).

## Set up languages

Open Settings → Languages:

| Setting | Key | Value |
| --- | --- | --- |
| Default language | `languages.default` | A code such as `en`, `fr` or `pt-br`. |
| Other languages | `languages.others` | Up to 19 other codes, separated by commas. |
| Language in URLs | `languages.urls` | `hide-default` (the default) or `all`. |

Or in code:

```ts
const cms = c.get('cms');
await cms.languages.save({ default: 'en', others: ['fr', 'vi'], urls: 'all' }, principal);
const languages = await cms.languages.get();
// { default: 'en', others: ['fr', 'vi'], all: ['en', 'fr', 'vi'], multilingual: true, prefixDefault: true }
```

If you remove a language, the site no longer serves its entries.

## URLs

| Language in URLs | Default language | Other languages | `/` |
| --- | --- | --- | --- |
| `hide-default` | `/about` | `/fr/a-propos` | The home page of the default language |
| `all` | `/en/about` | `/fr/a-propos` | Redirects to `/en` |

- If you change this setting, old links redirect.
- A slug is unique in each language. Language codes are reserved as slugs at the root of the site.
- A separate domain or subdomain for each language is not supported.

`cms.entries.urls(collection, records)`, `cms.collections.archiveUrl(collection, locale)` and `cms.languages.prefix(locale, languages)` build URLs.

## Translate entries

In the entry editor, select + Translate in the Languages box. The translation starts as a draft copy without the slug, status and publication date.

```ts
const french = await cms.entries.translate('pages', about.id, 'fr', principal);
const byLanguage = await cms.entries.translations(cms.collections.get('pages'), about, { principal });
byLanguage.get('fr')?.id; // the French translation
```

`cms.entries.translate` returns the translation that exists, or fails with `CMS_CONFLICT` if the user cannot open it. For a list of entries, use `cms.entries.translationsOf(collection, records, context)`.

The entries list shows one language at a time. Use the language filter, `?lang=fr` or `?lang=all`.

## Fields that are the same in every language

Some values, such as a price or an SKU, do not depend on the language. Turn on Same in every language in the field's settings, or declare the field in code:

```ts
fields: {
    price: field.integer({ nullable: true, translatable: false, label: 'Price' }),
}
```

When you save a new value, the CMS copies it to every translation. The revision of each translation also changes, so an open editor must reload before it can save. A user who cannot update every translation cannot change the value (`CMS_FORBIDDEN`).

This option is not available for long text, rich text, blocks, rows, vectors, slugs, unique fields and searched lists of text.

## Menus, terms and settings

- A menu location has one menu for all languages. An entry item links to the translation of the entry and shows its title, unless the item has its own label.
- A term has one name in all languages. Its archive exists in each language, such as `/fr/category/news`.
- Site settings, such as the title, have one value for all languages.

## Language switcher

```ts
helpers.languages({ style: 'flags-names' });              // 🇬🇧 English · 🇻🇳 Tiếng Việt
helpers.languages({ style: 'codes', layout: 'list' });     // EN, VI, one under the other
```

| Option | Values |
| --- | --- |
| `style` | `names` (the default), `flags`, `flags-names` or `codes` |
| `layout` | `inline` (the default) or `list` |

Editors can use the Language switcher block (`core/languages`) instead. Both show nothing on a site with one language. To draw your own switcher, read `site.languages`: `code`, `label`, `flag`, `url` and `current`.

The CMS adds `hreflang` links to each page and to the sitemaps, and sets `<html lang>`.

## Interface languages

The dashboard and themes write text with `__('…')`, and the English text is the key. See [Localization](/docs/localization.md).

- A site page uses the language of its content, or English if there is no catalog for it.
- The dashboard uses the language under Profile → Dashboard language. Without a choice, it uses the default language of the site.
- Error messages and the labels of settings and collections from the CMS library stay in English.

## Language packs

A language pack is a plugin that contains only translations:

```
lang-vi/
├── package.json
├── cossack-plugin.json
└── plugin/
    └── translations/
        ├── vi.json                  (the dashboard and themes)
        └── vi/
            └── support-desk.json    (the support-desk plugin)
```

```json
{
  "schemaVersion": 1,
  "name": "lang-vi",
  "version": "1.0.0",
  "description": "Vietnamese for the CMS dashboard and the default theme.",
  "translations": ["vi"]
}
```

To create one:

1. Run `pnpm exec cossack lang add vi` in a CMS project. It writes `src/lang/vi.json` with every key.
2. Translate the values: `{ "Save changes": "Lưu thay đổi" }`.
3. Move the file to `plugin/translations/vi.json` in the pack.

Install a pack with `pnpm exec cossack add plugin <package>`. It needs no grant. Your own `src/lang/<code>.json` overrides a pack, and a pack overrides the `lang/<code>.json` of a plugin.
