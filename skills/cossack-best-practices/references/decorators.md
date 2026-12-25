# Decorators

Import them from `@cossackframework/core`.

## Classes

`@Page(options?)` marks pages and layouts. `@Component(options?)` marks reusable components and takes the same options.

| Option | Value |
|---|---|
| `transport` | `'http'` (default), `'sse'`, `'durable-object'` |
| `scope` | `(c) => string`. Who shares real-time state. See `realtime.md` |
| `stateful` | `true` saves the state in the Durable Object |
| `stateVersion`, `migrateState` | Raise the version and convert the state when a saved field is renamed or changes type |
| `channels` | Names for `@State({ channel })` |
| `middlewares` | Guards and other server middleware |
| `services` | Service classes that this layout or page owns |
| `ssg` | `true`, or `{ enabled, generateStaticParams }` |
| `allowCrossSiteForms` | Accept form posts from other sites |

`@Service()` marks a class for injection with `@Inject(ServiceClass)`.

## Fields

| Decorator | Use |
|---|---|
| `@State()` | Synced from the server to the browser. Replace the value to change it |
| `@Store()` | The same for objects and arrays. Nested changes also update: `this.form.tags.push('new')` |
| `@ClientState()`, `@ClientStore()` | The same, but never sent to the server |
| `@Validate({ rules, config })` | Rules for one of the fields above. See `validation.md` |
| `@Ref()` | A DOM element |

`@State` and `@Store` options: `channel`, `flash` and `old` (see `forms.md`). `@State({ send: false })` keeps a large field out of server calls.

The browser receives every `@State` and `@Store` field, also `private` ones. Do not put secrets in them.

```typescript
@Ref() declare inputRef: RefObject<HTMLInputElement>;

onMount() { this.inputRef.value?.focus(); }
render() { return html`<input ref=${this.inputRef} />`; }
```

There is no `@Prop()`. Type the props with `declare`, and do not name a prop like a method:

```typescript
@Component()
export class Badge extends Cossack {
    declare props: { variant?: 'primary' | 'secondary' };
    render() { return html`<span class=${this.props.variant ?? 'primary'}>${this.children}</span>`; }
}
```

## Methods

| Decorator | Use |
|---|---|
| `@Server(options?)` | Runs on the server. The browser calls it as RPC |
| `@Client()` | Runs in the browser |
| `@Shared()` | Runs where it is called. For pure functions |
| `@Computed()` | A derived getter. Not cached |
| `@Optimistic('method')` | Shows the expected result of a `@Server` method at once |
| `@On('click')` | An event of the component's own elements. Also `mount` and `navigate-complete` |
| `@OnDocument(event, options?)`, `@OnWindow(event, options?)` | Options: `throttle` or `debounce` in ms. Removed automatically |
| `@OnEvent('tasks:changed')` | An event from `this.broadcastEvent()` |
| `@Task`, `@ServerTask`, `@ClientTask`, `@VisibleTask` | See `tasks.md` |
| `@PreventNavigation()` | Blocks navigation while the method returns true |

`@Server` options:

| Option | Use |
|---|---|
| `input` | Schema for the arguments. Use it on every method that takes arguments |
| `authorize` | Access check after validation |
| `timeout` | In ms |
| `upload: { maxBytes }` | Stream one large file |
| `maxResponseBytes` | Default 1 MiB |
| `channel` | A name from `@Page({ channels })` |

```typescript
@OnWindow('scroll', { throttle: 200 })
handleScroll() { /* ... */ }

@Server()
async increment() { this.count++; }

// Synchronous. No fetch, navigation or server calls.
@Optimistic('increment')
preview() { optimistic<Counter>(this).increment('count', 1); }
```

If an optimistic call fails with a timeout or a network error, the server may have saved the change. Read the data again. Do not repeat the call.

## Helpers

```typescript
import { Image, defineServerMiddleware } from '@cossackframework/core';

const logPath = defineServerMiddleware(async (c, next) => {
    console.log(c.req.path);
    await next();
});

Image({ src: '/photo.jpg', width: 600, height: 400, fit: 'cover', format: 'webp', alt: 'Description' });
```

`Image` resizes only on Cloudflare, with Image Resizing enabled and `VITE_COSSACK_IMAGE_PROVIDER=cloudflare` set at build time.

`createTypedDecorators<{ Channels: 'feeds' }>()` returns `State` and `Server` with checked channel names.
