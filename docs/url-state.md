---
title: "Typed URL state"
description: "Read and change typed query values in the URL."
---

# Typed URL state

`defineUrlState` declares query values, such as search, filters, sorting, and page numbers. The server and the browser read them the same way.

```ts
import { defineUrlState, url, type InferUrlState } from '@cossackframework/core/url-state';

export const filters = defineUrlState({
    search: url.string(),
    page: url.integer({ default: 1, min: 1 }),
    sort: url.enum(['name', 'price']),
    tags: url.array(url.string()),
});

export type Filters = InferUrlState<typeof filters>;

filters.read('/list?search=books&page=2').values;
// { page: 2, search: 'books', sort: 'name', tags: [] }

filters.url('/list?utm=mail#rows', { search: '雪 & books', page: 2 });
// /list?utm=mail&page=2&search=%E9%9B%AA+%26+books#rows
```

`@cossackframework/core` exports the same helpers.

## Use it in a component

`this.urlState(definition)` reads the values, and `this.updateUrlState(definition, patch, options)` changes them and navigates. Do not read them in the constructor.

```ts
import { Cossack, Page, Client, server$, defineUrlState, url } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

const filters = defineUrlState({
    search: url.string(),
    page: url.integer({ default: 1, min: 1 }),
});

@Page({ transport: 'http' })
export default class List extends Cossack {
    get filters() { return this.urlState(filters); }

    label = server$(async (search: string, page: number) => `${search}:${page}`, {
        initial: '',
        deps: () => [this.filters.search, this.filters.page] as const,
    });

    @Client()
    next() {
        return this.updateUrlState(filters, { page: this.filters.page + 1 }, {
            history: 'push',
        });
    }

    render() {
        return html`<p>${this.label}</p><button @click=${this.next}>Next page</button>`;
    }
}
```

- `history` is `'push'` (default) or `'replace'`.
- `updateUrlState` returns the outcome of the [navigation](./prevent-navigation.md). It keeps query values that you did not change.
- A `server$` optional dependency needs a fallback, such as `this.filters.optional ?? false`, because dependencies cannot be `undefined`.
- In a server method, the URL is the one of the call, not of the page. Pass the values as arguments.

After a navigation to the same page, `@ClientState` and `@ClientStore` values stay, and an input with a unique `id` keeps its focus. These values cannot contain getters: navigation then fails with `COSSACK_NAVIGATION_DRAFT_ACCESSOR`.

## Codecs

| Codec | Accepts | Default |
| --- | --- | --- |
| `url.string({ minLength, maxLength })` | Text, also empty | `''` |
| `url.number({ min, max })` | A finite number | `0` |
| `url.integer({ min, max })` | A safe integer | `0` |
| `url.boolean()` | `true` or `false` | `false` |
| `url.enum(['name', 'price'])` | One of the values | The first value |
| `url.array(codec, { maxItems })` | Repeated keys, such as `tags=books&tags=tools` | `[]` |
| `url.optional(codec)` | The values of the codec | `undefined` |
| `url.custom({ default, parse, serialize })` | Your own format. `parse` returns `undefined` for invalid text. Both functions are synchronous. | `default` |

Every codec except `optional` accepts `default`.

An invalid or repeated value uses the default, and one invalid item resets the whole array. `filters.read(url).issues` lists the problems, each with a `field` and a `code`. A bare `tags` means an empty array, and `tags=` means one empty string.

## Build URLs

`filters.url(current, patch)` returns a path with the query and fragment. Set a field to `undefined` to reset it. Defaults are left out unless you pass `{ defaults: 'include' }` as the third argument. Other query values and the fragment stay.

Unknown fields and wrong values throw a `UrlStateError`. A query over 64 KiB or 1,024 pairs also throws. A definition can have 128 fields, a string 2,048 characters, and an array 100 items.
