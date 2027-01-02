---
title: "Styling"
description: "Style an application with Tailwind CSS or plain CSS."
---

# Styling

The entry point is `src/style.css`, which `src/client/entry-client.ts` imports.

Projects with the `ui` feature use Tailwind CSS 4 and start with this file. No PostCSS or Tailwind configuration file is needed:

```css
@import "tailwindcss";
@import "@cossackframework/ui/theme/base.css";
@import "@cossackframework/ui/theme/theme.css";
```

The UI components have their own plain CSS, in the `components` layer. A class that you pass to a component always wins over it, also in the hover state.

## Without Tailwind

Other projects start with an empty file and without Tailwind. Write [custom CSS](#custom-css), or add Tailwind with `pnpm add -D tailwindcss @tailwindcss/vite` and `@import "tailwindcss";`. The `cossack/vite` preset finds the package.

The UI components do not need Tailwind. To remove it from a project, uninstall the two packages and use this file:

```css
@import "@cossackframework/ui/theme/base.css";
@import "@cossackframework/ui/theme/tokens.css";
```

The pages of the dashboard and the CMS need Tailwind.

## Color themes

To use a color theme, add `@import "@cossackframework/ui/theme/themes/<name>.css";` after the other imports, or run `cossack create --theme <name>`. The names are `neutral`, `zinc`, `stone`, `gray`, `slate`, `blue`, `green`, and `red`.

## Tailwind classes

Use the classes in your templates, also with expressions:

```typescript
render() {
    return html`
        <button class="px-4 py-2 rounded ${this.active ? 'bg-primary text-primary-foreground' : 'bg-muted'}" @click=${this.toggle}>
            Notifications
        </button>
    `;
}
```

For values that a class cannot express, use `style`: `style="width: ${this.progress}%"`.

A component can accept classes from its parent. The spread (`...=${rest}`) passes `class` and other attributes to the element:

```typescript
// Button.ts
import type { ButtonAttributes } from '@cossackframework/renderer/attributes';

@Component()
export class Button extends Cossack<ButtonAttributes> {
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
component(Button, { class: 'w-full' }, 'Submit')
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
