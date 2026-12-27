---
title: Dashboard
description: List, create, edit and delete the rows of your models in the dashboard.
---

# Dashboard

`cossack add dashboard` adds `/dashboard`, with pages for users, roles, sessions and settings. The pages are served from `@cossackframework/dashboard`. `src/dashboard.config.ts` holds your choices.

## Screens for your models

Give a model to `defineResource()`:

```ts
// src/dashboard.config.ts
import { defineResource, type DashboardConfig } from '@cossackframework/dashboard';
import { Category, Product } from '@/models';

export const dashboard: DashboardConfig = {
  resources: [
    defineResource(Category),
    defineResource(Product, {
      columns: ['name', 'stock', 'state', 'category'],
      filters: ['state', 'category'],
      search: ['name', 'description'],
    }),
  ],
};
```

Each model gets a menu item, a list at `/dashboard/<name>`, and a form for new and existing rows. The list has a search, filters, sorting, pages and bulk delete. The first page of the dashboard shows the number of rows.

The form follows the columns of the model: a menu for an enum or a many-to-one relation, a checkbox for a boolean, a date control for a date, and so on. The server checks each value against the type of its column. Forms also work without JavaScript.

## Options

| Option | Use |
| --- | --- |
| `name` | The address and the start of the permissions. Default: the table name, such as `blog-posts` |
| `label`, `singular` | The titles. Default: from the name |
| `icon` | An icon from `@cossackframework/solar-icons` |
| `columns` | The columns of the list. Default: the first five |
| `form` | The fields of the form, in order. Default: all that people can change |
| `search` | The columns that the search reads. Default: the title column. `[]` removes the search |
| `filters` | Menus above the list, for enum and boolean columns and many-to-one relations |
| `order` | The order at the start, such as `{ name: 'asc' }`. Default: the newest first |
| `title` | The column that names a row. Default: `name`, `title`, `label`, `email` or `slug` |
| `fields` | Settings of one field, see below |
| `can` | Who can do what, see below |
| `only` | Which rows a person can see, see below |

`fields` has these settings for a column or relation:

```ts
defineResource(Product, {
  fields: {
    stock: { label: 'In stock', hint: 'The number in the shop.', schema: input.number({ min: 0 }) },
    website: { type: 'url' },
    createdAt: { readOnly: true },
  },
});
```

| Setting | Use |
| --- | --- |
| `label`, `hint` | The texts of the field |
| `type` | `text`, `textarea`, `email`, `url`, `number`, `boolean`, `date`, `datetime`, `select`, `json` |
| `required` | Default: true if the column is not nullable and has no default |
| `readOnly` | Shows the value only |
| `options` | The choices of a `select` |
| `schema` | An [input schema](./validation.md) or another Standard Schema. It checks the value after the column type |

## Permissions

A resource adds four permissions to the roles pages: `products:read`, `products:create`, `products:update` and `products:delete`. The administrator has all of them. Without `products:read`, the pages answer 404 and the menu item is hidden.

`can` replaces a permission with `true`, `false` or a function of the user:

```ts
defineResource(Invoice, {
  can: { create: false, delete: user => user.email === 'owner@example.com' },
});
```

`only` limits a person to some rows. A new row gets the same values:

```ts
defineResource(Note, { only: user => ({ ownerId: user.id }) });
```

It also limits the choices in the forms of other resources.

## Limits

- The model needs one primary key column.
- A column with `select: false`, or of the type `blob`, is never shown.
- A relation needs its key column in the model, such as `categoryId`, to be a filter.
- A relation shows the first 500 rows.
- Times are in UTC.
- A row of a model with a `@DeleteDateColumn()` gets a delete date. It stays in the database.
- The [CMS](./cms/index.md) has its own content types and does not use `resources`.

## Your own pages

Add a page under `src/pages/dashboard/`, and a link in `navigation`:

```ts
export const dashboard: DashboardConfig = {
  navigation: [{ id: 'reports', label: 'Reports', href: '/dashboard/reports', authorization: { permission: 'products:read' } }],
};
```

A link does not protect its page. [Protect the page](./authorization.md) too. A page at the address of a resource, such as `src/pages/dashboard/products/index.ts`, replaces it. To change a page of the package, copy it with `cossack eject dashboard <path>`.
