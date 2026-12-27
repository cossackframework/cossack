---
title: "Styling"
description: "Use Tailwind CSS and custom CSS in Cossack applications."
---

# Styling

Cossack uses Tailwind CSS 4 by default. The entry point is `src/style.css`, which `src/client/entry-client.ts` imports. No PostCSS or Tailwind configuration file is needed.

Projects with the `ui` feature start with this file:

```css
@import "tailwindcss";
@import "@cossackframework/ui/theme/base.css";
@import "@cossackframework/ui/theme/theme.css";
@source "../node_modules/@cossackframework/ui/dist";
```

The minimal preset writes an empty file. Add `@import "tailwindcss";` to use Tailwind.

To use a color theme, add `@import "@cossackframework/ui/theme/themes/<name>.css";` after `theme.css`, or run `cossack create --theme <name>`. The names are `neutral`, `zinc`, `stone`, `gray`, `slate`, `blue`, `green`, and `red`.

## Tailwind classes

Use the classes in your templates, also with expressions:

```typescript
render() {
    return html`
        <input
            class="w-full p-2 border rounded ${this.hasError('email') ? 'border-red-500' : 'border-gray-300'}"
            type="email"
            .value="${this.email}"
        />
        ${this.hasError('email')
            ? html`<span class="text-red-500 text-sm">${this.getError('email')}</span>`
            : ''}
    `;
}
```

For values that a class cannot express, use `style`: `style="width: ${this.progress}%"`.

A component can accept classes from its parent. The spread (`...=${rest}`) passes `class` and other attributes to the element:

```typescript
// Button.ts
interface ButtonProps {
    [key: string]: any;
}

@Component()
export class Button extends Cossack {
    declare props: ButtonProps;

    render() {
        const { ...rest } = this.props;

        return html`
            <button class="bg-blue-500 hover:bg-blue-700 text-white py-2.5 px-5 cursor-pointer" ...=${rest}>
                ${this.children}
            </button>
        `;
    }
}
```

In the parent:

```typescript
html`<${Button} class="w-full">Submit</${Button}>`
```

## Custom CSS

### Scoped Component Styles

Declare `static styles` with the `css` tag. The rules apply only to the elements that the component renders:

```typescript
import { Cossack, css, html } from '@cossackframework/core';

export class Card extends Cossack {
    static styles = css`
        .card { border: 1px solid #e5e7eb; border-radius: 0.75rem; }
        .card h3 { margin: 0; }
    `;

    render() {
        return html`<div class="card"><h3>${this.props.title}</h3></div>`;
    }
}
```

Cossack adds the styles to `<head>` once, no matter how many instances render, and removes them after the last instance is gone. Put global rules such as `@font-face` and `@property` in `src/style.css`.

### Per-Component `<style>` Blocks

A `<style>` tag inside `render()` is not scoped: its rules apply to the whole page, and each instance adds a copy. Use `static styles` instead.

### Global CSS

Add global rules to `src/style.css`, after the imports.
