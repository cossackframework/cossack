# Cossack Renderer

A Lit-compatible template renderer for the Light DOM and SSR. Projects from
`cossack create` include it. To use it alone:

```bash
pnpm add @cossackframework/renderer
```

## Components

A component extends `CossackElement`, declares reactive properties and returns a
template from `render()`:

```typescript
import { CossackElement, html } from '@cossackframework/renderer';

export class MyCounter extends CossackElement {
  static properties = { count: { state: true } };
  declare count: number;

  constructor() {
    super();
    this.count = 0;
  }

  render() {
    return html`<button @click=${() => this.count++}>${this.count}</button>`;
  }
}

new MyCounter().mount(document.getElementById('app'));
```

### Server rendering

```typescript
import { collectComponentStyles, renderComponentStyles, renderToString } from '@cossackframework/renderer/server';

const { result: body, styles } = collectComponentStyles(() => renderToString(page, { hydrate: true }));
const head = renderComponentStyles(styles); // <style> elements for <head>
```

`renderToString` does not include component styles. The Cossack framework puts
them in `<head>` for you.

## Template Syntax

| Form | Result |
| --- | --- |
| `title=${value}` | Attribute. `null`, `undefined` or `nothing` removes it. A boolean HTML attribute such as `hidden` follows `true` and `false`. Other attributes get the text `true` or `false` |
| `class="btn btn-${variant}"` | Text attribute. `null`, `undefined` and functions add no text. `nothing` removes the attribute |
| `?disabled=${value}` | Boolean attribute: present when the value is truthy |
| `.value=${value}` | DOM property. `nothing` sets `undefined` |
| `@click=${handler}` | Event listener. `nothing` turns it off |
| `...=${object}` | Spread. Keys can be `id`, `?disabled`, `.value` or `@click` |

SSR, hydration and client updates use the same rules.

### Spread Attributes

```typescript
// <button class="cs-button primary" id="save" type="button">
html`<button class="cs-button" ...=${{ id: 'save', type: 'submit', class: 'primary' }} ...=${{ type: 'button' }}>Save</button>`
```

- A later spread replaces the value of an earlier spread.
- A spread replaces a static attribute of the same name. When the key goes away,
  the earlier value comes back.
- `class` and `className` add their tokens to the element's class.
- Each spread adds its own event listener, so all handlers run.
- Do not use a spread key together with a bound attribute of the same name. The
  result is not defined.

### Unsafe HTML

`unsafeHTML(string)` renders raw HTML. Never pass untrusted input to it.

### SVG Fragments

Use `svg` for a fragment whose root nodes are SVG elements:

```typescript
import { html, svg } from '@cossackframework/renderer';

const dot = (x: number, color: string) => svg`<circle cx=${x} cy="12" r="6" fill=${color}></circle>`;

html`<svg viewBox="0 0 100 24">${[dot(12, 'red'), dot(32, 'blue')]}</svg>`
```

### Rendering Nothing

`nothing` renders no child node and removes an attribute:

```typescript
import { html, nothing } from '@cossackframework/renderer';

html`<p title=${title ?? nothing}>${showMessage ? message : nothing}</p>`
```

## Using Components in Templates

Bind the class in tag position. The closing tag binds the same class:

```typescript
html`
  <${ChildComponent} someProp="value" count=${3} @select=${(event: Event) => console.log(event.type)}>
    <span>Child content</span>
  </${ChildComponent}>
`
```

| Attribute | Prop |
| --- | --- |
| `name="text"` | `name: 'text'` |
| `name` | `name: true` |
| `name=${value}` | `name: value` |
| `name="a ${b}"` | Text. `nothing` removes the prop |
| `.prop=${v}`, `?bool=${v}`, `@event=${f}` | The same key with its prefix |
| `...=${props}` | Every key of `props`. Later attributes override earlier ones |

The content becomes `children`. Render it with `${this.children}`. For named
slots, pass templates as props: ``footer=${html`<p>…</p>`}``.

If the class is chosen at runtime, use `component(Class, props, children)`.
TypeScript cannot infer types in template holes, so annotate callback parameters
and write object props with `satisfies`.

## Component Styles

```typescript
import { CossackElement, css, html } from '@cossackframework/renderer';

const gap = 12;

class Notice extends CossackElement {
  static styles = css`
    .notice { display: flex; gap: ${gap}px; }
    @media (width < 40rem) { .notice { display: block; } }
  `;

  render() {
    return html`<div class="notice">Ready</div>`;
  }
}

class EmphasizedNotice extends Notice {
  static styles = [Notice.styles, css`.notice { border: 2px solid currentColor; }`];
}
```

- `css` accepts numbers and other `css` results. For a raw string that you trust,
  use `unsafeCSS`.
- `styles` can be a nested array.
- The renderer scopes selectors and keyframe names to the elements that the
  component creates. A child component has its own scope. Content that a parent
  passes in keeps the parent's scope.
- `:host`, `:host-context` and `::slotted` are errors, because there is no Shadow DOM.
- `unsafeHTML` content and DOM nodes that you add yourself can miss the scope.
- Scoping is not a security boundary, and inherited CSS properties still inherit.
- Put global at-rules that can conflict (`@font-face`, `@property`, `@layer` order)
  in the application stylesheet, because component styles load in first-use order.

## Template Checks

`cossack check templates` and the Vite build check each `html` and `svg` template:
element structure, binding forms, markup in a template without a tag, and the
types of attributes, events, properties and component props. Errors fail the build.
`@cossackframework/typescript-plugin` shows the same problems in the editor.

## Directives

Import directives from `@cossackframework/renderer`.

| Directive | Use |
| --- | --- |
| `repeat(items, keyFn, template)` | Keyed list |
| `map(items, template)` | List without keys |
| `join(items, template, separator)` | List with a separator: a value or a function |
| `range(start, end, step?)` | Array of numbers. `range(0, 5)` gives 0 to 4 |
| `when(condition, yes, no?)` | One of two templates |
| `choose(value, cases, fallback?)` | The template of the matching case |
| `classMap(object)`, `styleMap(object)` | Class and style values. `styleMap` accepts `fontSize`, `'font-size'` and `'--gap'` |
| `ref(callback)` | The DOM element |
| `live(value)` | Compares with the live DOM value. Use it for inputs |
| `bind(this, path)` | Two-way binding of `.value` or `.checked` to a state field. Accepts paths such as `'address.street'` |
| `key(value, template)` | Recreates the content when the value changes |
| `guard(dependencies, template)` | Renders again only when a dependency changes |
| `cache(template)` | Keeps the DOM of a template that you switch away from |
| `ifDefined(value)` | Removes the attribute only for `undefined` |
| `preventDefault(handler, options?)` | Calls `event.preventDefault()` first. On a form it also turns off native validation, unless you pass `{ novalidate: false }` |

```typescript
html`<ul>${repeat(items, (item) => item.id, (item) => html`<li>${item.text}</li>`)}</ul>`

html`<input .value=${bind(this, 'email')} />`

html`${choose(status, [
  ['idle', () => html`<i>Idle</i>`],
  ['loading', () => html`<b>Loading…</b>`],
], () => html`<span>Unknown</span>`)}`
```

## Context API

```typescript
import { createContext } from '@cossackframework/renderer';

const ThemeContext = createContext('light'); // default value

class App extends CossackElement {
  render() {
    this.provide(ThemeContext, 'dark');
    return html`<${Child} />`;
  }
}

class Child extends CossackElement {
  render() {
    return html`<span>${this.consume(ThemeContext)}</span>`;
  }
}
```

## Reactive Controllers

A controller shares logic between components:

```typescript
import { ReactiveController, ReactiveControllerHost } from '@cossackframework/renderer';

class ClockController implements ReactiveController {
  value = new Date();
  private timer?: ReturnType<typeof setInterval>;

  constructor(private host: ReactiveControllerHost) {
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

class ClockElement extends CossackElement {
  private clock = new ClockController(this);

  render() {
    return html`<time>${this.clock.value.toLocaleTimeString()}</time>`;
  }
}
```
