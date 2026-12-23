# View transitions

- Navigation: set `viewTransitions: true` in `createClientApp`. Set types with `data-transition-types="nav-forward"` on a link.
- A state change on the same page: use `this.startViewTransition()`.

```typescript
@Client()
showTab(name: string) {
    this.startViewTransition(() => { this.activeTab = name; }, ['tab-switch']);
}
```

Name only the part that moves, and only for that type. The rest of the page then stays live and can be clicked. Put the CSS in `src/style.css`, not in a component:

```css
:root:active-view-transition-type(tab-switch) { view-transition-name: none; }
:root:active-view-transition-type(tab-switch) .tab-content { view-transition-name: tab-content; }
:root:active-view-transition-type(tab-switch)::view-transition { pointer-events: none; }

@media (prefers-reduced-motion: no-preference) {
    :root:active-view-transition-type(tab-switch)::view-transition-new(tab-content) {
        animation: slide-in 0.2s ease-out both;
    }
}
@keyframes slide-in { from { transform: translateX(1rem); opacity: 0; } }
```

- `::view-transition-old(.name)` matches a `view-transition-class`, not a type.
- Do not set `:root { view-transition-name: none; }` without a type. It turns off the page animation of navigation.
- A name must be on the page only once. If a page has several tab sets, name only the set that changes.
- `Tabs` of `@cossackframework/ui` already slides its underline and animates its panel. It needs no view transition. If you use one, set `--cs-tabs-panel-animation: none` on it.
- The framework turns off view transition animations if the user prefers reduced motion. Do the same for your other animations.
- For more animation work, use [Modern Web Guidance](https://github.com/GoogleChrome/modern-web-guidance) if it is installed.
