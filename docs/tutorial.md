---
title: "Tutorial"
description: "Build a small task list with a database, a form and a test."
---

# Tutorial

You build a task list: a page that reads tasks from a database, a form that adds a task, and a button that marks it as done. You need Node.js 22.19 or later and pnpm.

## 1. Create the project

```sh
npx cossack create task-list --preset=minimal --features=database --package-manager=pnpm
cd task-list
pnpm install
```

The command asks where the application will run. Choose Cloudflare Workers or Node.js. This tutorial works with both.

Start the development server and open the address that it prints:

```sh
pnpm migrate
pnpm dev
```

You see "Welcome to Cossack". Keep the server running, and use a second terminal for the other commands.

## 2. Change the page

`src/pages/index.ts` is the page `/`. Replace its content:

```ts
import { Client, ClientState, Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ transport: 'http' })
export default class HomePage extends Cossack {
  @ClientState() count = 0;

  @Client()
  increase() {
    this.count++;
  }

  render() {
    return html`
      <main>
        <h1>Tasks</h1>
        <button @click=${this.increase}>Clicked ${this.count} times</button>
      </main>
    `;
  }
}
```

Save the file and click the button. When a `@ClientState()` field gets a new value, the page updates. `@Client()` keeps the method in the browser.

## 3. Add a table

Record the models that the project has now. You do this once per project, so that Cossack can find your changes later. Then create a model:

```sh
pnpm cossack migration snapshot
pnpm cossack generate model Task
```

The second command also adds `Task` to the list in `src/models/index.ts`. Replace the content of `src/models/Task.ts`:

```ts
import { BaseEntity, Column, Entity, PrimaryGeneratedColumn } from '@cossackframework/database';

@Entity({ tableName: 'tasks' })
export class Task extends BaseEntity {
  @PrimaryGeneratedColumn()
  declare id: number;

  @Column({ type: 'varchar', length: 200 })
  declare title: string;

  @Column({ type: 'boolean', default: false })
  declare done: boolean;
}
```

Write the migration, and create the table:

```sh
pnpm cossack migration generate create_tasks
pnpm migrate
```

## 4. Show, add and finish tasks

First write the rule for a title in its own file, so you can test it. Create `src/tasks.ts`:

```ts
/** Returns the title without extra spaces, or null when it is empty or too long. */
export function cleanTitle(value: unknown): string | null {
  const title = typeof value === 'string' ? value.trim() : '';
  return title && title.length <= 200 ? title : null;
}
```

Replace the content of `src/pages/index.ts`:

```ts
import { Client, Cossack, Page, Server, State, server$ } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { html, preventDefault } from '@cossackframework/renderer';
import { Task } from '@/models/Task';
import { cleanTitle } from '@/tasks';

@Page({ transport: 'http' })
export default class HomePage extends Cossack {
  @State() error = '';

  tasks = server$(
    async () => (await Task.find({ order: { id: 'desc' } }))
      .map(task => ({ id: task.id, title: task.title, done: Boolean(task.done) })),
    { initial: [] },
  );

  @Server({ input: input.string() })
  async addTask(value: string) {
    const title = cleanTitle(value);
    this.error = title ? '' : 'Write 1 to 200 characters.';
    if (title) await Task.insert({ title, done: false });
  }

  @Server({ input: input.number({ integer: true, min: 1 }) })
  async finishTask(id: number) {
    await Task.update({ id }, { done: true });
  }

  @Client()
  async submit(event: Event) {
    const form = event.target as HTMLFormElement;
    await this.addTask(String(new FormData(form).get('title')));
    if (this.error) return;
    form.reset();
    await this.refresh$('tasks');
  }

  @Client()
  async finish(id: number) {
    await this.finishTask(id);
    await this.refresh$('tasks');
  }

  render() {
    return html`
      <main>
        <h1>Tasks</h1>
        <form @submit=${preventDefault(this.submit)}>
          <label for="title">New task</label>
          <input id="title" name="title">
          <button type="submit">Add</button>
          ${this.error ? html`<p role="alert">${this.error}</p>` : ''}
        </form>
        <ul>
          ${this.tasks.map(task => html`
            <li>
              ${task.title}
              ${task.done ? html`<strong>done</strong>` : html`<button @click=${() => this.finish(task.id)}>Finish</button>`}
            </li>
          `)}
        </ul>
      </main>
    `;
  }
}
```

- `server$` loads data on the server. Its code and the database never reach the browser.
- A `@Server()` method also runs on the server. The browser calls it like any other method, without `fetch()`. Anyone can call it with any value, so it checks its input.
- `refresh$` loads the tasks again after a change.

Add a task, finish it, and reload the page. The task is still there. Then submit an empty form to see the error.

## 5. Add a test

Create `src/tests/tasks.test.ts`:

```ts
import { expect, it } from 'vitest';
import { cleanTitle } from '@/tasks';

it('removes the spaces around a title', () => {
  expect(cleanTitle('  Buy milk ')).toBe('Buy milk');
});

it('refuses an empty title and a long one', () => {
  expect(cleanTitle('   ')).toBeNull();
  expect(cleanTitle('x'.repeat(201))).toBeNull();
});
```

Run the tests and check the types:

```sh
pnpm test
pnpm typecheck
```

## 6. Put it online

`pnpm build` makes the production version.

- **Cloudflare**: create the production database, apply the migrations to it, and set `APP_URL`. Then [deploy with the secrets](./deployment.md#variables-and-secrets).
- **Node.js**: on the server, set `APP_ENV=production`, `APP_URL` and a private `APP_SECRET`. Run `pnpm migrate`, then `pnpm start`.

[Deployment](./deployment.md) has the details.

## If something goes wrong

The development server shows the error in the browser, with the file and the line. The page reloads when you save the fix.

## Next steps

- [Routing](./routing.md): more pages, and pages with parameters
- [Forms Handling](./forms.md): forms that also work without JavaScript
- [Authentication](./authentication.md): sign-in
- [Styling](./styling.md): CSS and Tailwind
