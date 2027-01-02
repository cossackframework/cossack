# UI package

`@cossackframework/ui` has components in the style of shadcn/ui, with plain CSS. They work with and without Tailwind.

```sh
cossack add ui                 # add the package and its CSS
cossack add ui --theme=blue
cossack add ui button          # copy Button into src/components/ui/ to change it
```

`src/style.css` must contain these lines after `@import "tailwindcss";`. Without Tailwind, import `tokens.css` in place of `theme.css`.

```css
@import "@cossackframework/ui/theme/base.css";
@import "@cossackframework/ui/theme/theme.css";
@import "@cossackframework/ui/theme/themes/blue.css";   /* optional */
```

A class that you pass to a component wins over its own style, also in the hover state: `bg-red-600 hover:bg-red-700`.

## Components

```ts
import { html, component } from "@cossackframework/renderer";
import { ArrowRightIcon } from "@cossackframework/solar-icons/arrow-right";
import { Button, Input, Icon } from "@cossackframework/ui";

html`
  ${component(Button, { variant: "default", "@click": this.save }, "Save")}
  ${component(Input, { type: "email", placeholder: "you@example.com" })}
  ${component(Icon, { entry: ArrowRightIcon, variant: "duotone", size: 20 })}
`;
```

- `Button` variants: `default`, `secondary`, `destructive`, `outline`, `ghost`, `link`. Sizes: `default`, `sm`, `lg`, `icon`.
- `Icon` uses [Solar icons](https://github.com/saoudi-h/solar-icons). Styles: `line`, `bold`, `duotone`, `broken`, `outline`, `line-duotone`.
- `Card` has no padding. Pass `padding: "default"`, or use `CardHeader`, `CardBody` and `CardFooter`.

| Group | Components |
|---|---|
| Forms | Form, Field, Label, Input, PasswordInput, InputGroup, InputOTP, Textarea, NativeSelect, Combobox, MultiSelect, Checkbox, Switch, RadioGroup, Slider, Toggle, ToggleGroup, Calendar, DatePicker, ColorPicker, IconPicker, CodeEditor |
| Layout and display | Card, Table, DataTable, Tabs, Accordion, Collapsible, Separator, Resizable, ScrollArea, Sidebar, Avatar, Badge, Alert, Skeleton, Progress, Spinner, Typography, Kbd, Item, Empty, Carousel, AspectRatio |
| Overlays and menus | Modal, AlertDialog, Sheet, Drawer, Popover, Tooltip, HoverCard, DropdownMenu, ContextMenu, Menubar, NavigationMenu, Command, Breadcrumb, Pagination |
| Chat | Bubble, Message, MessageScroller, Marker, Attachment |

The README of the package lists all of them. To copy one, use its kebab-case name. `--force` overwrites an earlier copy.

A state prop `x` is controlled. `defaultX` sets only the first value, and `onXChange(next)` reports changes: `value`, `defaultValue`, `onValueChange`. There is no `onChange`. Native controls use `@input` and `@change`.

## Theme

- Neutral palettes: `neutral` (default), `zinc`, `stone`, `gray`, `slate`. Accent palettes: `blue`, `green`, `red`.
- To change a color, override its token in `:root` and `.dark`, for example `--primary`. Then use `bg-primary` or `text-primary`.
- `--radius` sets all corners.
- For dark mode, add `class="dark"` to `<html>`.

## Messages

Show the result of an action next to it with `notice(text, tone)`. Tones: `info`, `success`, `warning`, `error`.

```ts
import { notice } from "@cossackframework/ui/blocks";

render() {
    return html`${this.message ? notice(this.message, this.failed ? 'error' : 'success') : ''}<form>…</form>`;
}
```

Use `toast` only for messages that belong to no screen. It works only in the browser and needs one `Toaster` in the App.

## Focus management

`Modal` and `Sheet` use `<dialog>`, which traps focus itself. For other overlays, use `focusTrap`, `focusNext`, `focusFirst`, `focusLast` and `getTabbable` from `@cossackframework/core`:

```typescript
import { Cossack, On, Ref, focusTrap, focusNext, type RefObject } from '@cossackframework/core';

class CommandPalette extends Cossack {
    @Ref() declare panelRef: RefObject<HTMLDivElement>;
    private release?: () => void;

    onMount() { if (this.panelRef.value) this.release = focusTrap(this.panelRef.value); }
    onCleanup() { this.release?.(); } // restores the earlier focus

    @On('keydown')
    onKeydown(e: KeyboardEvent) {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        focusNext(this.panelRef.value!, { reverse: e.key === 'ArrowUp' });
    }
}
```

If the panel has nothing to focus, it needs `tabindex="-1"`. Do not use `this.container`, because it is not set for child components.
