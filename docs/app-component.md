---
title: "The Global App Component"
description: "The App component wraps the whole application and stays active during client-side navigation."
---

# The Global App Component

`src/App.ts` wraps every page and its layouts. Unlike a page, it stays active when the user navigates, so use it for state and elements that must persist, such as a theme, a cart or a music player.

`render()` must include `this.children`, which holds the current page:

```typescript
import { Cossack, Page, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class App extends Cossack {
    @State() theme: 'light' | 'dark' = 'light';

    toggleTheme() {
        this.theme = this.theme === 'light' ? 'dark' : 'light';
    }

    render() {
        return html`
            <div id="app-wrapper" class="${this.theme}">
                <nav>Global Nav</nav>
                ${this.children}
            </div>
        `;
    }
}
```

Pass the same class to the server and the browser. If they differ, the browser rebuilds the page instead of reusing the server HTML.

```typescript
// src/index.ts (server)
const app = createApp({ AppComponent: App });

// src/client/entry-client.ts (browser)
createClientApp({ container: '#root', AppComponent: App });
```

On the server, a new `App` is created for every request. The browser receives its state and keeps one instance.

## Navigation hooks

`onNavigateComplete(pathname)` runs after the first load and after each navigation, on the App, the active layouts, the current page and then the mounted components. A method with `@On('navigate-complete')` receives the same argument.

```typescript
@State() currentPath: string = '/';

onNavigateComplete(pathname: string) {
    this.currentPath = pathname;
}
```

Other browser code can listen for DOM events:

```typescript
// After the first load, when every component works, and after each navigation.
document.addEventListener('cossack:ready', (e) => {
    // { pathname, navigationType: 'initial' | 'push' | 'replace' | 'traverse', types?, scroll? }
    console.log(e.detail);
});

// Before a navigation starts.
document.addEventListener('cossack:before-navigate', (e) => {
    console.log(e.detail.fromPathname, e.detail.toPathname);
});
```
