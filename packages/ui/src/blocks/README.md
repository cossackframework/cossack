# Blocks

Blocks are complete UI sections made from `@cossackframework/ui` components.
Import them from `@cossackframework/ui/blocks`. They need the theme CSS.

| Block | Description | Eject with `cossack add ui` |
|---|---|---|
| AuthForm | Login and signup form with validation and provider buttons | `auth-form` |
| DashboardStat | Grid of metrics with trends | `dashboard-stat` |
| SettingsPanel | Settings page with switches, text inputs and action buttons | `settings-panel` |
| CommandPalette | Command search dialog with an optional Ctrl/Meta+K shortcut | `command-palette` |
| DashboardShell | Dashboard frame: sidebar, account menu, light and dark toggle, palette, notices and taskbar. Takes the user, the navigation and callbacks as props. Set the brand with `logo` or `mark`. `sidebarFooter` adds markup above the account menu | No |
| DashboardPage | Functions `pageHeader()`, `linkButton()` and `notice()` | No |
| ListPage | Functions for list screens: `listTable()`, `listFilters()`, `listFooter()`, `rowActions()`, `bulkBar()`, `selectAllBox()`, `selectBox()`, `toggleSelected()`, `countBadge()`, `tabFromQuery()`, `rememberTab()` | No |

```ts
import { component, html } from '@cossackframework/renderer';
import { DashboardStat, type StatItem } from '@cossackframework/ui/blocks';

const stats: readonly StatItem[] = [
    { id: 'orders', label: 'Orders', value: 0 },
    { id: 'errors', label: 'Errors', value: 2, change: '-3 this month', trend: 'down', tone: 'positive' },
];

component(DashboardStat, { stats, 'aria-label': 'Overview metrics' });
```

## DashboardStat

- Each metric needs a unique `id`. `value` is a finite number or formatted text.
- `trend` is the direction and `tone` is the meaning (default: neutral).
  Localize their text with `trendLabels` and `toneLabels`.
- `columns` is 2, 3 or 4 (default).

## AuthForm

AuthForm needs an `id` and an `onSubmit` callback. Your callback signs the user in.

## SettingsPanel

SettingsPanel needs an `id` and `sections` with unique section IDs and row keys.
Use `values` with `onValuesChange`, or `defaultValues` for local state. A button
row needs `action` text and `onAction`. For native submit and reset, put the panel
in a form.

## ListPage

The page owns the rows, the selection and the actions. Filters are a GET form.
`listTable` takes a `caption` and an `empty` text or template. With `clearLabel`,
`listFilters` shows a link that clears the search. Every function takes its labels
as options.
