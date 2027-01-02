import { Cossack, Client, ClientState, Optimistic, Server, server$, type ServerResourceStatus } from '@cossackframework/core';

interface User { id: number; name: string }
class Resources extends Cossack {
    users = server$(async (): Promise<User[]> => [], { initial: [] });
    selected = server$((): User | null => null, { initial: null });
    count = server$(() => 1, { initial: 0 });
    empty = server$(() => null, { initial: null });
    optional = server$((): User | undefined => undefined, { initial: undefined });
    protected hidden = server$(() => 1, { initial: 0 });

    check() {
        const status = this.resourceStatus$('users');
        const typed: ServerResourceStatus<User[]> = status;
        if (status.state === 'ready') {
            const users: User[] = status.value;
            status.value[0]?.name.toUpperCase();
            // @ts-expect-error Resource values retain the loader's field type.
            const numbers: number[] = status.value;
            void users; void numbers;
        }
        if (status.state === 'pending' && !status.hasValue) {
            const unavailable: undefined = status.value;
            void unavailable;
        }
        const selected = this.resourceStatus$('selected');
        if (selected.state === 'ready') {
            const user: User | null = selected.value;
            // @ts-expect-error Ready does not erase a nullable loader result.
            const required: User = selected.value;
            void user; void required;
        }
        const count = this.resourceStatus$('count');
        if (count.hasValue) {
            count.value.toFixed();
            // @ts-expect-error Number resources are not strings.
            count.value.toUpperCase();
        }
        const empty = this.resourceStatus$('empty');
        if (empty.state === 'ready') { const value: null = empty.value; void value; }
        const optional = this.resourceStatus$('optional');
        if (optional.state === 'ready') { const value: User | undefined = optional.value; void value; }
        void this.refresh$('users');
        void this.load$('selected').then(user => {
            const loaded: User | null = user;
            // @ts-expect-error Loaded values retain the loader's nullable type.
            const required: User = user;
            void loaded; void required;
        });
        // @ts-expect-error A member of Cossack is not a resource.
        void this.load$('props');
        const recovered = this.reconcile$(new Error('unknown'), 'users', 'selected');
        recovered.then(result => {
            const names: readonly ('users' | 'selected')[] = result.resources;
            if (result.state === 'failed') { const error: unknown = result.error; void error; }
            // @ts-expect-error Recovery snapshots are immutable.
            result.state = 'recovered';
            // @ts-expect-error Resource targets are immutable.
            result.resources.push('users');
            void names;
        });
        // @ts-expect-error Recovery requires at least one resource target.
        this.reconcile$(new Error('unknown'));
        // @ts-expect-error A member of Cossack is not a resource.
        this.reconcile$(new Error('unknown'), 'users', 'requestUpdate');
        // @ts-expect-error Resource names must exist on the host.
        this.reconcile$(new Error('unknown'), 'missing');
        // @ts-expect-error Arbitrary strings are not accepted as names.
        this.reconcile$(new Error('unknown'), 'users' as string);

        this.invalidate$('selected');
        // @ts-expect-error A resource must be a public field.
        void this.refresh$('hidden');
        // @ts-expect-error Misspelled targets fail before runtime.
        this.invalidate$('usres');
        // @ts-expect-error Resource names must exist on the component.
        this.resourceStatus$('missing');
        // @ts-expect-error Resource names cannot be arbitrary dynamic strings.
        this.resourceStatus$('users' as string);
        void typed;
    }
}

class Derived extends Resources {
    checkInherited() {
        const status = this.resourceStatus$('users');
        if (status.state === 'ready') { const user: User = status.value[0]!; void user; }
        // @ts-expect-error Names are checked in a derived class too.
        void this.refresh$('usres');
    }
}
void Resources; void Derived;

declare const binding: <T>(name: string) => T;

interface CounterStore {
    read(): Promise<{ count: number }>;
    increment(): Promise<void>;
}

export class DurableCounter extends Cossack {
    counter = server$(async () => binding<CounterStore>('COUNTER').read(), { initial: { count: 0 } });
    @ClientState() previewCount = 0;
    @ClientState() error = '';
    @ClientState() recovery = '';

    @Optimistic('increment')
    preview() { this.previewCount = this.counter.count + 1; }

    @Server()
    async increment() { await binding<CounterStore>('COUNTER').increment(); }

    @Client()
    async increase() {
        try {
            await this.increment();
            await this.refresh$('counter');
        } catch (failure) {
            this.error = failure instanceof Error ? failure.message : 'The result is unknown.';
            const result = await this.reconcile$(failure, 'counter');
            this.recovery = result.state;
            if (result.state === 'failed') {
                this.recovery = 'Read failed. Refresh when the connection is available.';
            }
        }
    }
}
