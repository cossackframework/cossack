---
title: 'Scroll Reveal'
description: 'Reveal elements when they scroll into view, including elements added later.'
---

# Scroll Reveal

`setupScrollReveal()` adds a class to elements when they scroll into view. It also handles elements that are added later, such as tab content, modals, and new pages after client navigation.

## Usage

Call it in your global `App` component. Import it from `@cossackframework/framework/scroll-reveal`, not from the `client` barrel, because the static build cannot load that barrel.

```typescript
import { Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { setupScrollReveal } from '@cossackframework/framework/scroll-reveal';

@Page({ transport: 'http' })
export default class App extends Cossack {
  private cleanupReveal?: () => void;

  onMount() {
    this.cleanupReveal = setupScrollReveal();
  }

  onCleanup() {
    this.cleanupReveal?.();
  }

  render() {
    return html`<div>${this.children}</div>`;
  }
}
```

Mark elements in any page or layout:

```html
<div class="scroll-reveal">I fade in when scrolled into view.</div>
```

Add the CSS:

```css
.scroll-reveal {
  opacity: 0;
  transform: translateY(30px);
  transition:
    opacity 0.6s,
    transform 0.6s;
}
.scroll-reveal.revealed {
  opacity: 1;
  transform: translateY(0);
}
```

## Options

```typescript
setupScrollReveal({
  selector: '.scroll-reveal', // elements to reveal
  revealedClass: 'revealed', // class added on reveal
  threshold: 0.1, // IntersectionObserver threshold
  rootMargin: '0px 0px -50px 0px',
  once: true, // reveal once (default); false toggles on leave
  root: null, // IntersectionObserver root; null is the viewport
});
```

It returns a cleanup function. On the server it does nothing.
