# Call methods between server and browser

Call `this.method(args)`. If the method has `@Server()` and the caller is in the browser, Cossack sends the request. Do not use `fetch()` for this.

```typescript
import { Cossack, Page, Server, Client, State, input, type InputOf } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

const renameInput = input.object({ id: input.string(), title: input.string({ required: true, maxLength: 200 }) });

@Page()
export default class TaskPage extends Cossack {
    @State() title = '';

    @Server({ input: renameInput })
    async rename({ id, title }: InputOf<typeof renameInput>) {
        await updateOwnTask(this.user!.id, id, title); // checks the owner
        this.title = title;                            // sent to the browser
    }

    @Client()
    async save() { await this.rename({ id: '1', title: 'New title' }); }

    render() { return html`<button @click=${this.save}>${this.title}</button>`; }
}
```

## Security

- Any visitor can call every `@Server()` method with any arguments. Validate with `input`, take the user from `this.user`, and check access to the record.
- A method without a decorator also becomes callable when a template uses it as an event handler (`@click=${this.remove}`). It then runs on the server. Always write `@Client()` or `@Server()` on handlers.
- A helper without a decorator is included in the browser bundle when a client method calls it. Keep secrets in `@Server()` methods.
- State that the browser sends back is not proof of anything. Read important values from the database, or lock an ID that the server set: `@State({ locked: true }) orderId = 0`. `this.orderId` then always has the value of the server.

## Arguments and results

`Date`, `Map`, `Set` and `bigint` arrive as they are. The rest travels as JSON:

- Models become plain objects with all their fields. Return only the fields that the browser may see.
- Functions, DOM nodes and events fail. Pass `event.target.value`, not the event.
- `File` works on HTTP and SSE pages, up to 32 MiB in total. For larger files, use `@Server({ upload: { maxBytes } })`. The method then gets an `UploadStream` (`name`, `type`, `size`, `stream()`).

## Streams, timeouts and errors

A `@Server()` method can be an `async *` generator. Read it with `for await`:

```typescript
const call = rpc$(this.generate(3), { timeout: 5_000 }); // rpc$ from core gives the browser types
for await (const step of call) console.log(step);
```

After a timeout, a cancel or a network error, the server may have finished the work. Do not repeat the call. Read the data again.

## Call the browser from the server

In a `@Server()` method, a call to a `@Client()` method runs it in every connected browser. This needs a real-time transport (see `realtime.md`):

```typescript
@Server()
async deleteTask(id: number) {
    await removeOwnTask(this.user!.id, id);
    this.showAlert('Task deleted!');
}

@Client()
showAlert(message: string) { alert(message); }
```
