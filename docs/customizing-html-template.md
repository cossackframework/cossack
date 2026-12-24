---
title: "Customizing the HTML Template"
description: "Set the HTML document around your pages with the htmlTemplate option."
---

# Customizing the HTML Template

The template is the HTML document around every page. New projects keep it in `src/root.ts` and pass it to `createApp()` in `src/index.ts`:

```typescript
export const template = `
    <!DOCTYPE html>
    <html lang="{{ cossackLang }}">
        <head>
            <meta charset="utf-8">
            {{ cossackScripts }}
        </head>
        <body class="custom-class">
            {{ cossackBody }}
        </body>
    </html>
`;

const app = createApp({ AppComponent: App, htmlTemplate: template });
```

| Placeholder | Content |
| --- | --- |
| `{{ cossackScripts }}` | The tags from `head()`, the styles, the page state and the client script. Keep it in `<head>`. |
| `{{ cossackBody }}` | The page inside `<div id="root">`. The browser needs this element. |
| `{{ cossackLang }}` | The language of the request (default: `en`). |
| `{{ cossackNonce }}` | The nonce of your [Content Security Policy](./content-security-policy.md), or nothing. |

Use each placeholder once, because a second copy is not replaced. Only `{{ cossackNonce }}` can repeat. Include `<meta charset="utf-8">` yourself.

## Function template

`htmlTemplate` can also be a function. It receives `cossackScripts`, `cossackBody` and `cossackNonce`:

```typescript
import type { TemplateHelpers } from '@cossackframework/framework/root';

const app = createApp({
    AppComponent: App,
    htmlTemplate: ({ cossackScripts, cossackBody }: TemplateHelpers) => `
        <!DOCTYPE html>
        <html lang="ar" dir="rtl">
            <head>
                <meta charset="utf-8">
                ${cossackScripts()}
            </head>
            <body>${cossackBody()}</body>
        </html>
    `,
});
```

## Whitespace in production

Production builds collapse whitespace between tags. The content of `<pre>`, `<textarea>`, `<script>` and `<style>` stays as it is. If your own CSS keeps whitespace on another element, add the class `whitespace-pre`, `whitespace-pre-wrap` or `whitespace-break-spaces` to that element.
