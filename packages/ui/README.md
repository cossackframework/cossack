# @cossackframework/ui

UI components for the Cossack Framework, built on native HTML elements and
Tailwind v4 classes. CSS variables set the colors.

## Install

```sh
cossack add ui                 # add the package and wire the CSS
cossack add ui --theme=blue    # also set a palette
cossack add ui button          # copy Button into your project
```

To wire it by hand, run `pnpm add @cossackframework/ui` and add this to
`src/style.css` after `@import "tailwindcss";`:

```css
@import "@cossackframework/ui/theme/base.css";
@import "@cossackframework/ui/theme/theme.css";

/* Without this line, Tailwind does not see the classes of the components. */
@source "../node_modules/@cossackframework/ui/dist";
```

## Usage

```ts
import { html } from "@cossackframework/renderer";
import { Button, Input, Icon } from "@cossackframework/ui";
import { ArrowRightIcon } from "@cossackframework/solar-icons/arrow-right";

html`
  <${Button} variant="default" @click=${this.save}>Save</${Button}>
  <${Input} type="email" placeholder="you@ex.com" />
  <${Icon} entry=${ArrowRightIcon} variant="duotone" size=${20} />
`;
```

For the props and the guide of a component, run
`pnpm exec cossack docs --package @cossackframework/ui --symbols --json`.
`cossack check templates` and the Vite build check the props in your templates.

## Components

| Group | Component | Native element or base | Description |
|---|---|---|---|
| Actions | Button | `<button>` | Variants default, secondary, destructive, outline, ghost, link. Sizes default, sm, lg, icon |
| | ButtonGroup, Toggle, ToggleGroup | `<button>` | Grouped and pressed buttons |
| | Spinner | | Loading spinner |
| Forms | Form, Field, Label | `<form>`, `<label>` | Form, field layout and label |
| | Input, Textarea, PasswordInput | `<input>`, `<textarea>` | Text inputs |
| | NativeSelect | `<select>` | Styled native select |
| | InputGroup | `<input>` | Input with a prefix or suffix |
| | Checkbox, Switch | `<input type="checkbox">` | Checkbox and toggle switch |
| | RadioGroup | `<input type="radio">` | Radio buttons |
| | Slider | `<input type="range">` | Range slider |
| | InputOTP | `<input>` | One-time code |
| | Combobox, MultiSelect | | Searchable choice of one or several values |
| | Calendar, DatePicker | `popover` | Dates as ISO strings, with minimum and maximum |
| | CodeEditor, ColorPicker, IconPicker | | Editors for code, colors and icons |
| | Turnstile | | [Cloudflare Turnstile](./docs/turnstile.md) check |
| Display | Card, Separator, Item, AspectRatio, ScrollArea, Resizable | | Layout |
| | Table | `<table>` | Table with TableHeader, TableBody, TableRow, TableHead, TableCell |
| | DataTable | `<table>` | Controlled server paging, filters, sorting and selection |
| | Avatar, AvatarGroup, Badge, Alert, Kbd, Typography, Empty | | Content |
| | Skeleton, Progress, SegmentBar | | Loading and progress |
| | CopyField | `<input readonly>` | Value with a Copy button. If the clipboard fails, it selects the text |
| | SecretNotice | | Value that you show one time, with a Copy and a Done button |
| | Carousel | | Slides |
| Overlay | Modal, Sheet, Drawer, AlertDialog | `<dialog>` | Dialogs and side panels |
| | Popover, DropdownMenu, ContextMenu, Menubar | `popover` | Popover and menus with keyboard control |
| | Tooltip, HoverCard | `popover` | Text or content on hover and focus |
| | Command | | Command list with search |
| | Toaster and `toast` | | Notifications |
| Navigation | Accordion, Collapsible | `<button>` | One section that opens and closes |
| | Tabs, Breadcrumb, Pagination, NavigationMenu, Sidebar | | Navigation |
| Chat | Bubble, Message, MessageScroller, Marker, Attachment | `<div>` | Chat messages, scroll area, dividers and files |
| Icons | Icon | `<svg>` | A Solar icon |

[Blocks](./src/blocks/README.md) are complete sections such as a login form.

## State props and callback names

- State `x` has three props: `x` when the parent controls it, `defaultX` for an
  initial value, and `onXChange(next, ...)` that proposes the next value.
- Other callbacks are `on` and a verb: `onSelect`, `onAction`, `onSubmit`.
- Input, Textarea, NativeSelect, Checkbox, Switch and Slider use native `@input` and
  `@change` listeners.
- CodeEditor, ColorPicker and IconPicker use `value` with `onChange(value)`.

| State | Callback | Components |
|---|---|---|
| `value` | `onValueChange` | Tabs, ToggleGroup, RadioGroup, Combobox, MultiSelect, Calendar, DatePicker, InputOTP, PasswordInput, Carousel |
| `open` | `onOpenChange` | Accordion, Collapsible, Modal, Sheet, Drawer, AlertDialog, Command, CommandPalette |
| `pressed` | `onPressedChange` | Toggle |
| `collapsed` | `onCollapsedChange` | Sidebar |
| `size` | `onSizeChange` | Resizable |
| `page` | `onPageChange` | Pagination |
| `state`, `selection` | `onStateChange`, `onSelectionChange` | DataTable |
| `mode` | `onModeChange` | AuthForm |
| `values` | `onValuesChange` | SettingsPanel |
| `token` (callback only) | `onTokenChange` | Turnstile |
| `search` (callback only) | `onSearchChange` | Command, CommandPalette |
| hover delay in ms | `openDelay` (300), `closeDelay` (150) | Tooltip, HoverCard, NavigationMenu |

A controlled component shows `x` until the parent renders a new value. To reject
a change, keep the old value. If `open` stays `true` after `onOpenChange(false,
event)`, a dialog opens again.

To turn off the panel animation of Tabs, set `--cs-tabs-panel-animation: none`.

## Theming

`theme.css` defines the shadcn color variables (`--primary`, `--background`,
`--border`, …) for `:root` and `.dark`, and maps them to Tailwind classes such as
`bg-primary`. It adds `success` and `warning` colors.

- Dark mode: add `class="dark"` to `<html>`.
- Radius: set `--radius` (default `0.625rem`) to change all corners.
- Colors: override a variable after the import:

```css
:root {
  --primary: oklch(0.488 0.243 264.376);
  --ring: oklch(0.488 0.243 264.376);
}
```

### Palettes

Import a palette after `theme.css`, or use `cossack add ui --theme=<name>`:

```css
@import "@cossackframework/ui/theme/themes/zinc.css";
```

`neutral` (default), `zinc`, `stone`, `gray` and `slate` change all surfaces.
`blue`, `green` and `red` change only the accent colors.

To choose a palette at runtime, import `palettes.css` after `theme.css` and name a
neutral and an accent palette. `UI_PALETTES` lists the palettes with sample colors.

```css
@import "@cossackframework/ui/theme/palettes.css";
```

```html
<meta name="ui-palette" content="zinc blue">  <!-- or <html data-palette="zinc blue"> -->
```

`pnpm --filter @cossackframework/ui palettes` generates `palettes.css` and
`palettes.ts` from `src/theme/themes/*.css`.

## Icons

Icon data is in a separate package: `pnpm add @cossackframework/solar-icons`.
Import each icon by its path and pass it to `Icon`:

```ts
import { ArrowRightIcon } from "@cossackframework/solar-icons/arrow-right";

html`<${Icon} entry=${ArrowRightIcon} variant="duotone" size=${20} />`;
```

`variant` is `line`, `bold`, `duotone`, `broken`, `outline` or `line-duotone`. A
missing style falls back to `line`. For a smaller bundle, import one style by its
name: `ArrowRightIconBold` from `@cossackframework/solar-icons/arrow-right`.

If data chooses the icon, keep a map of the icons that you use. Do not import the
full set, which is about 9 MB.

## Accordion and Collapsible

`Accordion` takes its header as `summary` and `Collapsible` as `trigger`: text or a
template. The header is a button, so a template must contain text (or set
`aria-label` in `triggerProps`) and no links or controls.

```ts
html`<${Accordion} id="lead-42" summary=${html`<strong>${lead.name}</strong>`}>${details}</${Accordion}>`;
```

Find-in-page opens closed panels.

## Progress values

`Progress` clamps `value` to `0..max`. Without a value it is indeterminate. A value
that is not finite, or a `max` that is not positive, throws an error.

## Controlled DataTable

```ts
html`<${DataTable<Row>} id="orders" ... />`;
```

- Give it a unique `id`, a caption, typed columns, a stable `getRowId`, the rows of
  the current page, `rowCount`, `state` and `onStateChange`.
- A column uses a row `key` or an `accessor`. `cell` renders custom content.
- The parent gets the rows for each state and ignores old responses. A change of
  sort, filter or page size goes back to page 1.
- `selection` keeps the IDs of rows on other pages. When filters, permissions or
  records change, update the selection in the parent.
- Use `loading`, `error` and `onRetry` for the request state.

## Native controls

- Button, Input, Label, Checkbox, Switch and Form take native attributes and
  `@event` listeners, not `onClick`.
- `event.currentTarget` is the control. Read it before an `await`.
- Set `type` on a Button in a form.
- Input's `size` is `default`, `sm` or `lg`.
- A class that you pass to Button, Input or Modal wins over the style of the component, also on hover. Add a `hover:` class when you change the background.
- Give each control a `Label` with `for`, or an `aria-label`.
- Input supports `.value`, `.checked`, `bind()` and `live()`.
- Form's `submit` callback prevents navigation and turns off native validation. Set
  `novalidate: false` to keep validation. Without `submit`, the form posts natively.
- RadioGroup needs a unique `name`, unique string values and an `aria-label` or
  `aria-labelledby`. `onValueChange(value, event)` gets the new value.
- Slider takes finite `value`, `min`, `max` and a positive `step`. Read
  `event.currentTarget.valueAsNumber` in `@input`.

## Ejecting components

`cossack add ui <name>` copies a component to `src/components/ui/<Component>.ts` and
its private helpers to `src/components/ui/internal/`. Names are kebab-case, such as
`date-picker`. If the file exists, the command fails. `--force` replaces the component
and its helpers.

CodeEditor, ColorPicker, IconPicker, DataTable, SegmentBar, CopyField, SecretNotice,
Turnstile and Icon cannot be ejected.
