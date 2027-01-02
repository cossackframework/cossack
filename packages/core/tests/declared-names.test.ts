import 'reflect-metadata';
import { expect, it } from 'vitest';
import { Client, ClientState, ClientTask, Optimistic, Server, State, Task } from '../src/shared/decorators';
import { Cossack } from '../src/shared/cossack';
import { bootstrapService } from '../src/shared/service-bootstrap';

it('refuses an @Optimistic() name that is not a server method', () => {
    class Counter extends Cossack {
        @State() count = 0;
        @Server() async increment() { this.count++; }
        @Client() close() {}
        @Optimistic('increments') preview() { this.count++; }
    }
    expect(() => new Counter()).toThrow(expect.objectContaining({
        code: 'COSSACK_OPTIMISTIC_ACTION_UNKNOWN',
        message: "[Cossack] @Optimistic('increments') on Counter.preview() names no @Server() method, so it never runs. Write one of these names: increment.",
    }));
    expect(() => new Counter()).toThrow('increments');

    class Closing extends Cossack { @Client() close() {} @Optimistic('close') preview() {} }
    expect(() => new Closing()).toThrow('Closing has no @Server() method.');
});

it('refuses the name in a service too', () => {
    class Cart { @State() total = 0; @Server() async add() {} @Optimistic('ad') preview() {} }
    expect(() => bootstrapService(new Cart())).toThrow(expect.objectContaining({ code: 'COSSACK_OPTIMISTIC_ACTION_UNKNOWN' }));
});

it('accepts a server method of the base class or of the subclass', () => {
    class Base extends Cossack { @Server() async save() {} }
    class Child extends Base { @Optimistic('save') preview() {} }
    class Abstract extends Cossack { @Optimistic('save') preview() {} }
    class Concrete extends Abstract { @Server() async save() {} }
    expect(() => [new Child(), new Concrete()]).not.toThrow();
});

it.each([
    ['a name that does not exist', 'nmae'],
    ['a field without a state decorator', 'plain'],
])('refuses a task that tracks %s', (_name, path) => {
    class Search extends Cossack<{ id: string }> {
        @State() name = '';
        @State() form = { email: '' };
        plain = 1;
        @Task({ track: [path] }) load() {}
    }
    expect(() => new Search()).toThrow(expect.objectContaining({
        code: 'COSSACK_TASK_FIELD_UNKNOWN',
        message: `[Cossack] The task Search.load() tracks '${path}', which is not a state field, so no change of it starts the task. Write one of these fields, or add @State() to the field: name, form.`,
    }));
});

it('refuses a task that tracks a path into a field', () => {
    expect(() => {
        class Search extends Cossack {
            @State() form = { email: '' };
            @Task({ track: ['form.email'] }) load() {}
        }
        return Search;
    }).toThrow(expect.objectContaining({ code: 'COSSACK_TASK_FIELD_UNKNOWN', message: "[Cossack] Search.load tracks 'form.email'. track takes field names: use 'form'." }));
});

it('accepts tracked fields of every kind and fields of the base class', () => {
    class Base extends Cossack { @State() id = ''; }
    class Search extends Base {
        @ClientState() open = false;
        @State() form = { email: '' };
        @ClientTask({ track: ['id', 'open', 'form'] }) load() {}
        @Task({ track: [] }) always() {}
        @Task() everyTime() {}
    }
    expect(() => new Search()).not.toThrow();
});
