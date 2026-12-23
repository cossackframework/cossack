---
title: "View Transitions"
description: "Animate navigation and state changes with the View Transitions API, and control scrolling."
---

# View Transitions

Cossack can animate client navigation and state changes with the browser's [View Transitions API](https://developer.mozilla.org/en-US/docs/Web/API/View_Transitions_API). Browsers without this API show the change without an animation.

## Enabling View Transitions

```typescript
// src/client/entry-client.ts
import { createClientApp } from '@cossackframework/framework/client/app';
import { App } from '../App';

createClientApp({
    container: '#root',
    AppComponent: App,
    viewTransitions: true,
    progressBar: true, // optional: a bar at the top during navigation
});
```

Navigation now cross-fades between pages. A [loading page](./loading.md) appears before the transition starts.

If the user prefers reduced motion, the framework turns these animations off.

## Navigation Scroll Behavior

This works with and without view transitions. Set the default with `navigation: { scroll: 'auto' }` in `createClientApp`.

| Policy | Behavior |
|---|---|
| `auto` (default) | New pages scroll to the URL fragment or the top. Back and forward restore the saved position. |
| `top` | Always scrolls to the top. |
| `preserve` | Keeps the current position. |

Override it for one navigation:

```html
<a href="/articles?page=2" data-scroll="preserve">Next page</a>
```

```typescript
this.redirect('/articles?page=2', { scroll: 'preserve' });
```

## Per-Link Transition Types

Types let you use different animations, for example for forward and back. Separate several types with spaces:

```html
<a href="/photo/42" data-transition-types="nav-forward">View photo</a>
```

```css
@media (prefers-reduced-motion: no-preference) {
    ::view-transition-old(.nav-forward) {
        animation-name: slide-out-left;
        animation-duration: 0.4s;
        animation-timing-function: ease-in;
        animation-fill-mode: both;
    }
    ::view-transition-new(.nav-forward) {
        animation-name: slide-in-right;
        animation-duration: 0.4s;
        animation-timing-function: ease-out;
        animation-fill-mode: both;
    }
}

@keyframes slide-out-left { to { transform: translateX(-100%); } }
@keyframes slide-in-right { from { transform: translateX(100%); } }
```

Put this CSS in `src/style.css`. Styles inside a component are removed with the old page, before the animation runs.

In code, use `this.redirect('/dashboard', { types: ['nav-forward'] })`. Use `await this.navigate(url, options)` if you need the outcome.

Back and forward navigation has no types.

## Same-Page Transitions

`this.startViewTransition()` animates a state change on the same page:

```typescript
import { Page, Cossack, Client, ClientState } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class Tabs extends Cossack {
    @ClientState() activeTab = 'overview';

    @Client()
    switchTab(name: string) {
        this.startViewTransition(() => {
            this.activeTab = name;
        });
    }

    render() {
        return html`
            <button @click=${() => this.switchTab('overview')}>Overview</button>
            <button @click=${() => this.switchTab('details')}>Details</button>
            <div class="tab-content">
                ${this.activeTab === 'overview'
                    ? html`<p>Overview content</p>`
                    : html`<p>Details content</p>`}
            </div>
        `;
    }
}
```

Pass types as the second argument: `this.startViewTransition(callback, ['expand'])`. On the server, the callback runs without a transition.

## Named Elements (Morph)

If both states have an element with the same `view-transition-name`, the browser morphs one into the other:

```css
.card-image-1 { view-transition-name: item-1; }   /* list page */
.detail-header { view-transition-name: item-1; }  /* detail page */
```

## Navigation events

These events fire on `document`:

| Event | `event.detail` |
| --- | --- |
| `cossack:before-navigate` | `fromPathname`, `toPathname`, `navigationType` |
| `cossack:ready` | `pathname`, `navigationType`, `types`, `scroll` |

`navigationType` is `initial`, `push`, `replace`, or `traverse` (back and forward).

Layouts keep their state between pages. For example, close a mobile menu when navigation starts:

```typescript
import { ClientState, OnDocument } from '@cossackframework/core';

@ClientState() mobileNavigationOpen = false;

@OnDocument('cossack:before-navigate')
closeMobileNavigationBeforeNavigate() {
    this.mobileNavigationOpen = false;
}
```

`supportsViewTransitions()` and `supportsViewTransitionTypes()` from `@cossackframework/core` return whether the browser supports each feature.
