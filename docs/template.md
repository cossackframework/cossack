---
title: 'Cossack Template'
description: 'Build user interfaces with the html template function.'
---

# Cossack Template

Templates use the `html` tag. The syntax is close to Lit.

```typescript
import { html } from '@cossackframework/renderer';

html`<h1>Hello ${name}</h1>`;
```

## Template Syntax

| Syntax | Effect |
| --- | --- |
| `name=${value}` | Sets an attribute. `null`, `undefined`, and `nothing` remove it. |
| `?disabled=${value}` | Adds the attribute if the value is true. A number adds it if it is not 0. |
| `.value=${value}` | Sets a DOM property. |
| `@click=${handler}` | Adds an event listener. |
| `...=${object}` | Sets every key of the object as an attribute. |

Quotes around the expression are optional.

`nothing` renders nothing. Use the `svg` tag for a fragment inside an `<svg>` element:

```typescript
import { html, svg, nothing } from '@cossackframework/renderer';

html`<p title=${this.hint ?? nothing}>${this.error ? html`<b>${this.error}</b>` : nothing}</p>`;
html`<svg viewBox="0 0 10 10">${svg`<circle cx="5" cy="5" r="4" />`}</svg>`;
```

A value can be text, a number, a template, a list, or nothing. A function is not text: call it, `${this.label()}`. In development it throws `COSSACK_TEMPLATE_FUNCTION_TEXT`. In production it renders nothing, and the log has the error.

Text is escaped. To render an HTML string, use `unsafeHTML`. Do not pass it content from users that is not sanitized:

```typescript
import { unsafeHTML } from '@cossackframework/renderer';

html`<div>${unsafeHTML('<p>Hello</p>')}</div>`;
```

### Table rows

Write the `<tbody>`, because browsers insert a missing one, and then the server-rendered table must be built again:

```typescript
html`<table><tbody>${rows.map(row => html`<tr><td>${row.name}</td></tr>`)}</tbody></table>`;
```

### Event Binding

```typescript
html`<form @submit=${this.handleSubmit}>...</form>`;
html`<button @click=${() => this.remove(item)}>Remove</button>`;
```

## Using Components in Templates

Use the class as the tag, also in the closing tag:

```typescript
html`
  <div class="parent">
    <${ChildComponent} someProp="value">
      <span>Child content</span>
    </${ChildComponent}>
  </div>
`;
```

Attributes become `props`:

| Attribute | Prop |
| --- | --- |
| `name="text"` | `name: 'text'` (character references decoded) |
| `name` (bare) | `name: true` |
| `name=${value}` | `name: value`, any value |
| `name="a ${b}"` | `name: 'a …'`, text. `nothing` in it removes the prop |
| `.prop=${v}`, `?bool=${v}`, `@event=${f}` | the same key with its prefix |
| `...=${props}` | every key of `props`. Later attributes override earlier ones |

Prop names keep their case.

The content between the tags becomes `this.children`. For a named slot, pass a template as a prop:

```typescript
html`<${Card} footer=${html`<small>Updated today</small>`}><h1>Title</h1></${Card}>`;

class Card extends Cossack<{ footer?: TemplateResult }> {
  render() {
    return html`<div class="card">${this.children}<footer>${this.props.footer}</footer></div>`;
  }
}
```

Use `component(Class, props, children)` for a class that you choose at runtime:

```typescript
import { component } from '@cossackframework/renderer';

const notes = { info: InfoNote, warning: WarningNote };
html`${component(notes[this.kind], { text: 'Saved' })}`;
```

TypeScript cannot infer types inside a template. Annotate callback parameters, such as `onValueChange=${(value: string) => ...}`, and use `satisfies` for object props, such as `items=${[...] satisfies Item[]}`.

## Template Checks

The Vite build and `cossack check` check every `html` and `svg` template:

- Unclosed or wrongly nested elements, and `<div />` on an HTML element.
- Bindings that are not one of the forms above, or that are inside a comment.
- A template literal with markup but without the `html` tag.
- Types of attributes, events, properties, and component props, including missing props. Write `count=${3}`, not `count="3"`.
- A `<script>` that the browser runs (a warning), because it does not run when the template is rendered in the browser. Run the code in `onMount` instead.

Errors fail the build. The dev server reports them while you edit. To turn the check off in the build, use `cossackApp({ pages: { templateDiagnostics: false } })` in `vite.config.ts`.

### Editor

`@cossackframework/typescript-plugin` shows the same errors in the editor and completes tags, attributes, and props. Generated applications have it. In another project, install it as a dev dependency and add:

```json
{
  "compilerOptions": {
    "plugins": [{ "name": "@cossackframework/typescript-plugin" }]
  }
}
```

For VS Code, also add this to `.vscode/settings.json`:

```json
{ "typescript.tsserver.pluginPaths": ["."] }
```

The TypeScript 7 native compiler does not run editor plugins.

## Directives

Import them from `@cossackframework/renderer`.

### `repeat` (Keyed Lists)

Renders a list and moves the existing DOM nodes when the order changes. Without the key function, the index is the key.

```typescript
import { repeat } from '@cossackframework/renderer';

html`
  <ul>
    ${repeat(
      items,
      (item) => item.id,
      (item) => html` <li>${item.text}</li> `,
    )}
  </ul>
`;
```

### `map`, `join`, and `range`

```typescript
html`<ul>${map(items, (item) => html`<li>${item.name}</li>`)}</ul>`; // any iterable, without keys
html`${join(names, (n) => n, ', ')}`;                               // "a, b, c"; the separator can be a function
html`${range(0, 5).map((n) => html`<li>${n}</li>`)}`;               // 0 to 4; range(end), range(start, end, step)
```

### `classMap` & `styleMap`

```typescript
import { classMap, styleMap } from '@cossackframework/renderer';

const classes = { active: isActive, error: hasError };
const styles = { color: 'red', display: isVisible ? 'block' : 'none' };

html`<div class="${classMap(classes)}" style="${styleMap(styles)}">...</div>`;
```

`styleMap` accepts `'font-size'`, `fontSize`, and `'--gap'`.

### `ref`

`ref` is an attribute, not an import. It accepts a function or an object from `createRef()` or `@Ref()`. See [References](./refs.md).

```typescript
html`<input ref=${(el: HTMLInputElement) => console.log(el)} />`;
```

### `bind`

Binds a form element to a field in both directions. It works with `.value` and `.checked`, and with a path into an object or array:

```typescript
html`<input .value=${bind(this, 'email')} />`;
html`<input type="checkbox" .checked=${bind(this, 'active')} />`;
html`<input .value=${bind(this, 'address.street')} />`;
```

For a path, each edit assigns a new object to the field, so the component renders and tasks that track `address` run.

### `live`

By default, a property is written only when the bound value changes, so the user's edits stay. `live()` compares with the current value in the DOM instead. Use it, for example, for a reset button. It does not write edits back to your state.

```typescript
html`<input .value=${live(this.email)} />`;
```

### `key`

Builds the content again when the key changes, for example to restart an animation:

```typescript
html`<div>${key(currentIndex, html`<div class="animate-fade-in">${child}</div>`)}</div>`;
```

### `preventDefault`

Prevents the default action of the event and then calls the handler. On a form it also adds `novalidate`, which turns off the browser's own validation. Pass `{ novalidate: false }` to keep that validation.

```typescript
html`<form @submit=${preventDefault(this.onSave)}></form>`;
```

### `when` and `choose`

`when` renders one of two templates. The second one is optional.

```typescript
html`${when(isOn, () => html`<p>On</p>`, () => html`<p>Off</p>`)}`;
```

`choose` works like a `switch`:

```typescript
html`${choose(status, [
  ['idle', () => html`<i>Idle</i>`],
  ['loading', () => html`<b>Loading…</b>`],
], () => html`<span>Unknown</span>`)}`;
```

### `ifDefined`

Removes an attribute only for `undefined`. Other values, also `null`, are rendered as text.

```typescript
html`<a href=${ifDefined(url)}>link</a>`;
```

### `guard`

Runs the function again only when a dependency changes. Values are compared with `===`:

```typescript
html`${guard([query, page], () => renderResults(query, page))}`;
```

### `cache`

Keeps the DOM and state of a template while another one is shown:

```typescript
html`${cache(this.showA ? html`<${PanelA} />` : html`<${PanelB} />`)}`;
```

## Context API

Share a value with every component below:

```typescript
import { createContext } from '@cossackframework/renderer';

export const ThemeContext = createContext('light'); // default value

// In the render() of a parent:
this.provide(ThemeContext, 'dark');

// In the render() of a component below it:
const theme = this.consume(ThemeContext);
```

## Reactive Controllers

A controller holds logic that several components share. Create it as a field, such as `private clock = new ClockController(this)`:

```typescript
import { ReactiveController, ReactiveControllerHost } from '@cossackframework/renderer';

class ClockController implements ReactiveController {
  host: ReactiveControllerHost;
  value = new Date();
  private timer?: number;

  constructor(host: ReactiveControllerHost) {
    this.host = host;
    host.addController(this);
  }

  hostConnected() {
    this.timer = setInterval(() => {
      this.value = new Date();
      this.host.requestUpdate();
    }, 1000);
  }

  hostDisconnected() {
    clearInterval(this.timer);
  }
}
```

## Using Cossack Renderer with Other Frameworks

`@cossackframework/renderer` also works without the framework. Components extend `CossackElement`:

```typescript
import { CossackElement, html } from '@cossackframework/renderer';

export class MyCounter extends CossackElement {
  static properties = {
    count: { state: true },
    label: { state: true },
  };

  declare count: number;
  declare label: string;

  constructor() {
    super();
    this.count = 0;
    this.label = 'Count';
  }

  increment() {
    this.count++;
  }

  render() {
    return html`
      <div>
        <span>${this.label}: ${this.count}</span>
        <button @click="${() => this.increment()}">+</button>
      </div>
    `;
  }
}
```

In the browser, mount it into an element. On the server, render it to a string:

```typescript
import { renderToString } from '@cossackframework/renderer/server';

new MyCounter().mount(document.getElementById('app'));

const htmlString = renderToString(new MyCounter().render());
```
