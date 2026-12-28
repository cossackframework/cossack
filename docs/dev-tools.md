---
title: "DevTools"
description: "See your changes without a reload, open a component in your editor, and inspect its state."
---

# DevTools

## Edit while a page is open

When you save a component, the open page changes and keeps its state, such as the text in a form field with `@State()`. This works for changes in `render()`, in browser methods, and in imports.

The page reloads for every other change: fields, server methods, `init()`, `head()`, `onMount()`, code outside the class, and files that export something else than components.

## Find a component

The DevTools show which component drew a part of the page, open its file in your editor, and log its state. They run only in the development server. Turn them on in `vite.config.ts`:

```ts
import { cossackApp } from 'cossack/vite';

export default cossackApp({ pages: { developmentTraces: true } });
```

| Action | Result |
| --- | --- |
| Hold `Ctrl` and move the mouse | Highlight the component and show its file name. |
| `Ctrl`+click | Open the file in your editor. |
| `Ctrl`+`Shift`+click | Log a snapshot of the component to the browser console. The click does not run the component's own action. |
| **Record trace** and **Log snapshot** (bottom right) | Record what the page does. See [Development traces](./development-traces.md). |

## Choose the editor

`Ctrl`+click uses [`__open-in-editor`](https://github.com/vitejs/launch-editor) of the Vite development server. It opens the editor that is running. To choose one, set `LAUNCH_EDITOR` when you start the server:

```sh
LAUNCH_EDITOR=code pnpm dev
```
