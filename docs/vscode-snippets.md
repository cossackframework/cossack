---
title: "VSCode Snippets"
description: "VS Code snippets for pages, layouts, components, services, and middleware."
---

# VSCode Snippets

New projects include these snippets. In an existing project, copy [`cossack.code-snippets`](https://github.com/cossackframework/cossack/blob/master/packages/scaffold/template/.vscode/cossack.code-snippets) into your `.vscode/` directory.

Type a prefix in a `.ts` file and press `Tab`.

| Prefix | Inserts |
|--------|-------------|
| `cpage` | Page |
| `cpagelayout` | Page inside a `Layout` component from `@/components/Layout`, which you create first |
| `cpagedynamic` | Page with route params, `server$` data, and `head()` |
| `clayout` | Layout file |
| `ccomponent` | Component with props and children |
| `capi` | API route with `defineApi` |
| `cmiddleware` | Server middleware |
| `cauthguard` | Middleware that redirects guests to `/login` |
| `cservice` | Service with state and methods |
| `cstate` | `@State()` field |
| `cstatechannel` | `@State({ channel })` field |
| `cclientstate` | `@ClientState()` field |
| `cform` | A form with `createForm()` and its `@Server` method |
| `cprops` | Typed props |
| `cserver` | `@Server()` method |
| `cclient` | `@Client()` method |
| `cshared` | `@Shared()` method |
| `coptimistic` | `@Optimistic()` handler |
| `chead` | `head()` method |
| `cdata` | `server$` field |
| `cinit` | `init()` method |
| `conmount` | `onMount()` hook |
| `concleanup` | `onCleanup()` hook |
| `ccompose` | Child component with props and children |
| `ctranslate` | `__()` translation call |
