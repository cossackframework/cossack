# Template directives

Import them from `@cossackframework/renderer`. They work in SSR and in the browser.

| Directive | Use |
|---|---|
| `repeat(items, keyFn, template)` | List whose rows keep their DOM and state when the order changes. Without `keyFn`, the index is the key |
| `join(iterable, fn, separator)` | List with a separator, which can be a function |
| `ifDefined(value)` | Leaves out the attribute only for `undefined` |
| `bind(this, 'field')` | Two-way binding. Accepts paths such as `address.city` |
| `live(value)` | Compares with the value in the DOM. Does not write back |
| `preventDefault(handler, { novalidate }?)` | For `@submit`. Also sets `novalidate`, unless you pass `false` |
| `guard(deps, factory)` | Renders again only when `deps` change (`===`, or each item of an array) |
| `cache(value)` | Keeps the DOM and state of a template while another one shows |
| `key(value, template)` | Builds the template again when `value` changes |
| `unsafeHTML(string)` | Raw HTML. Never use it with user input |

```typescript
import {
    html, repeat, join, ifDefined, bind, preventDefault, guard, cache, key,
} from '@cossackframework/renderer';

html`<ul>${repeat(items, item => item.id, item => html`<li>${item.name}</li>`)}</ul>`;
html`${join(names, name => name, ', ')}`;

html`<ul>${names.map(name => html`<li>${name}</li>`)}</ul>`; // without keys
html`${this.user ? html`<p>Signed in</p>` : html`<a href="/auth/login">Sign in</a>`}`;
html`<div class="px-2 ${isActive ? 'active' : ''}" style="color: ${failed ? 'red' : 'inherit'}"></div>`;
html`<a href=${ifDefined(this.url)}>Link</a>`;

html`<form @submit=${preventDefault(this.save)}>
    <input .value=${bind(this, 'email')} />
    <input type="checkbox" .checked=${bind(this, 'active')} />
</form>`;

html`${guard([query, page], () => renderResults(query, page))}`;
html`${cache(showA ? html`<div>A</div>` : html`<p>B</p>`)}`;
html`${key(currentIndex, html`<div class="animate-fade-in">${child}</div>`)}`;
```

A plain attribute `href=${value}` is left out for `null`, `undefined` and `false`.

For conditions, lists without keys, classes and styles, write plain JavaScript as above. There is no `when`, `choose`, `map`, `range`, `classMap` or `styleMap`.

For DOM elements, use `ref=${this.inputRef}` with a field `inputRef = createRef<HTMLInputElement>()`. See `decorators.md`.
