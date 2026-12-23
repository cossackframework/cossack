---
title: "Focus Management"
description: "Move and trap keyboard focus in menus, dialogs and command palettes."
---

# Focus Management

`@cossackframework/core` exports helpers that move and trap keyboard focus. They work with any DOM element.

| Helper | What it does |
| :--- | :--- |
| `getTabbable(root)` | Returns the elements in `root` that Tab can reach, in DOM order |
| `focusFirst(root)`, `focusLast(root)` | Focuses the first or last tabbable element. If there is none, it focuses `root`, which then needs `tabindex="-1"` |
| `focusNext(root, options?)` | Focuses the next tabbable element, and wraps around at the end. `reverse: true` goes backward. `from` sets the start element (default: the focused element) |
| `focusTrap(root)` | Focuses the first tabbable element and keeps Tab inside `root`. Returns a function that removes the trap and restores the earlier focus |

Get the element from a [`@Ref`](./refs.md). `this.container` is not set for child components or for pages inside the App.

## Trap focus in an overlay

A native `<dialog>`, which the UI package uses for `Modal` and `Sheet`, traps focus itself. Use `focusTrap` for other overlays.

```typescript
import { Cossack, Ref, focusTrap, type RefObject } from '@cossackframework/core';

class MyDialog extends Cossack {
    @Ref() declare panelRef: RefObject<HTMLDivElement>;
    private releaseTrap?: () => void;

    onMount() {
        if (this.panelRef.value) this.releaseTrap = focusTrap(this.panelRef.value);
    }

    onCleanup() {
        this.releaseTrap?.();
    }
}
```

## Move focus with the arrow keys

```typescript
import { Cossack, Component, Client, On, Ref, focusFirst, focusNext, type RefObject } from '@cossackframework/core';

@Component()
export class DropdownMenu extends Cossack {
    @Ref() declare menuRef: RefObject<HTMLElement>;

    @Client()
    openMenu() {
        const menu = this.menuRef.value;
        if (!menu) return;
        menu.showPopover();
        focusFirst(menu);
    }

    @On('keydown')
    onKeydown(e: KeyboardEvent) {
        const menu = this.menuRef.value;
        if (!menu || !menu.matches(':popover-open')) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            focusNext(menu);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            focusNext(menu, { reverse: true });
        } else if (e.key === 'Escape') {
            menu.hidePopover();
        }
    }
}
```

If you do not use `focusTrap`, store `document.activeElement` before you open the overlay and focus it again on close.
