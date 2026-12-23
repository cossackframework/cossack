---
name: setup-ui
description: Set up the UI package (@cossackframework/ui) in a Cossack app. Use when the user asks for UI components, a theme or dark mode.
disable-model-invocation: true
user-invocable: true
---

# Set up the UI package

For components, focus helpers and forms, see `ui.md` and `forms.md` in `cossack-best-practices`.

## 1. Choose a theme

Ask the user. If they are not sure, use `neutral`.

| Palette | Changes |
|---|---|
| `neutral` (default), `zinc`, `stone`, `gray`, `slate` | All surfaces |
| `blue`, `green`, `red` | Only the primary color, focus rings and charts |

## 2. Install

```bash
cossack add ui --theme blue
```

Check that `src/style.css` has these lines after `@import "tailwindcss";`:

```css
@import "@cossackframework/ui/theme/base.css";
@import "@cossackframework/ui/theme/theme.css";
@import "@cossackframework/ui/theme/themes/blue.css";   /* only for another palette than neutral */
@source "../node_modules/@cossackframework/ui/dist";
```

If `@source` is missing, add it. Without it, most components have no styles.

## 3. Add a demo page

```ts
import { Cossack, Page, ClientState, Client } from "@cossackframework/core";
import { html, component } from "@cossackframework/renderer";
import { ArrowRightIcon } from "@cossackframework/solar-icons/arrow-right";
import { Button, Input, Label, Card, Icon } from "@cossackframework/ui";
import { notice } from "@cossackframework/ui/blocks";

@Page()
export default class DemoPage extends Cossack {
    @ClientState() saved = false;
    @Client() save() { this.saved = true; }

    render() {
        return html`
            ${component(Card, { padding: "default" }, html`
                ${this.saved ? notice("Saved.", "success") : ""}
                ${component(Label, { for: "email" }, "Email")}
                ${component(Input, { id: "email", type: "email" })}
                ${component(Button, { "@click": this.save }, "Save")}
                ${component(Icon, { entry: ArrowRightIcon, variant: "duotone", size: 20 })}
            `)}
        `;
    }
}
```

Show the result of an action with `notice()` next to it, not with a toast.

## 4. Optional

- To change a component, copy it with `cossack add ui button`. The copy is in `src/components/ui/Button.ts`. `--force` overwrites it.
- For dark mode, add `class="dark"` to `<html>`. For a toggle, change the class on `document.documentElement`.
- For a custom overlay, use `focusTrap` from core. Do not use it on `Modal` or `Sheet`.

## 5. Verify

1. `cossack typecheck` passes.
2. With `pnpm run dev`, the components have styles in light and dark mode.
3. A click on Save shows the notice.
