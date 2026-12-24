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

If the user prefers reduced motion, the framework turns off all view transition animations, also those of `this.startViewTransition()`.

## Navigation Scroll Behavior

This works with and without view transitions. Set the default with `navigation: { scroll: 'auto' }` in `createClientApp`.

| Policy | Behavior |
|---|---|
| `auto` (default) | New pages scroll to the URL fragment or the top. Back and forward restore the saved position. The browser scrolls to a `#` link on the same page, also with `scroll-behavior: smooth`. |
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
    :root:active-view-transition-type(nav-forward)::view-transition-old(root) {
        animation: slide-out-left 0.4s ease-in both;
    }
    :root:active-view-transition-type(nav-forward)::view-transition-new(root) {
        animation: slide-in-right 0.4s ease-out both;
    }
}

@keyframes slide-out-left { to { transform: translateX(-100%); } }
@keyframes slide-in-right { from { transform: translateX(100%); } }
```

`::view-transition-old(.name)` does not match a type. It matches a `view-transition-class`.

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
        }, ['tab-switch']);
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

The second argument is a list of types. On the server, the callback runs without a transition.

By default, the whole page fades and ignores clicks during the animation. To animate only the tab content, add this to `src/style.css`:

```css
:root:active-view-transition-type(tab-switch) { view-transition-name: none; }
:root:active-view-transition-type(tab-switch) .tab-content { view-transition-name: tab-content; }
:root:active-view-transition-type(tab-switch)::view-transition { pointer-events: none; }
```

Without the type, `:root { view-transition-name: none; }` also turns off the page animation of navigation.

The `Tabs` component of `@cossackframework/ui` animates its underline and panel itself. If you put it in a view transition, set `--cs-tabs-panel-animation: none` on it, so that the panel does not animate twice.

## Named Elements (Morph)

If both states have an element with the same `view-transition-name`, the browser morphs one into the other. A name must be on the page only once, or the browser skips the animation.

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
