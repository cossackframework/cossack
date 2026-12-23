---
title: "Prevent Navigation"
description: "Warn users about unsaved changes before they leave a page."
---

# Prevent Navigation

A method with `@PreventNavigation()` can stop the user from leaving the page. Return `true` to stop the navigation. The method can be async.

```typescript
import { Cossack, Page, State, PreventNavigation } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class UnsavedForm extends Cossack {
    @State() isDirty = false;

    @PreventNavigation()
    shouldBlock() {
        return this.isDirty;
    }

    render() {
        return html`
            <input @input=${() => this.isDirty = true} />

            ${this._pendingNavigation ? html`
                <div class="modal">
                    <p>Unsaved changes! Leave anyway?</p>
                    <button @click=${() => this.confirmNavigation(true)}>Yes</button>
                    <button @click=${() => this.confirmNavigation(false)}>No</button>
                </div>
            ` : ''}
        `;
    }
}
```

`this._pendingNavigation` is set while a navigation waits. `confirmNavigation(true)` leaves the page, and `confirmNavigation(false)` stays.

Only the method of the current page runs, not one in a layout. It does not run for a reload, a closed tab or a link to another site. For those, listen with `@OnWindow('beforeunload')`.

## Guards during back and forward

The guard also runs for the back and forward buttons. Cossack puts the blocked history entry back, and `confirmNavigation(true)` continues to the original entry.

If you change `history.state` yourself, keep the key `__cossackNavigation`. Without it, Cossack cannot restore the entry and reports `COSSACK_NAVIGATION_HISTORY_RESTORE_FAILED`.

## Navigation completion contract

In the browser, `await this.navigate(url, options)` returns the result after the page rendered:

```ts
const result = await this.navigate('/dashboard');
if (result.outcome !== 'completed') return;
```

| `outcome` | Meaning |
| --- | --- |
| `completed` | The new page is visible |
| `redirected` | The server redirected. `url` is the final address |
| `superseded` | A newer navigation replaced this one |
| `canceled` | A `@PreventNavigation` method stopped it |
| `failed` | An error occurred. `error` has the cause |

In server methods, use `redirect()` instead.

If a navigation fails, the browser loads the page normally. To handle the failure yourself, listen for `cossack:navigation-error` and call `preventDefault()`.

| Error code | Cause |
| --- | --- |
| `COSSACK_NAVIGATION_TIMEOUT` | The navigation took longer than 30 seconds, including your guard |
| `COSSACK_NAVIGATION_FETCH_TIMEOUT` | The request for the page took longer than 30 seconds |
| `COSSACK_NAVIGATION_RENDER_SKIPPED` | `shouldUpdate()` of the App returned `false` |

## Development diagnostics

In development, `document` receives an event for each step of a navigation:

```typescript
document.addEventListener('cossack:navigation-diagnostic', event => {
    console.debug((event as CustomEvent).detail);
});
```

`detail.phase` is one of these:

| Phase | Fields |
| --- | --- |
| `start` | `navigationType`: `push`, `replace` or `traverse` |
| `cache` | `decision`: `hit`, `miss` or `shared` |
| `invalidate` | `entries`: how many cached pages were cleared |
| `layouts` | `retained`, `created`, `retired` and `rootReplaced` |
| `scroll` | `behavior`, and `decision`: `preserve`, `history`, `top`, `fragment`, `fragment-missing` or `unavailable` |
| `transition` | `decision`: `disabled`, `unsupported`, `callback`, `typed`, `types-unsupported` or `animation-skipped` |
| `finish` | `outcome` and `committed` |
