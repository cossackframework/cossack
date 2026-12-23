import { Cossack, Page, Server, State, Client, Optimistic, input, HeadContext, HeadValue } from "@cossackframework/core";
import { TemplateResult } from "@cossackframework/renderer";
import { component, html } from "@cossackframework/renderer";
import { Button, ButtonGroup } from "@cossackframework/ui";

@Page({
    transport: 'http'
})
export class CounterHttp extends Cossack {
    @State()
    count = 0;

    public head(context: HeadContext): HeadValue {
        return {
            title: 'Counter (HTTP)'
        }
    }

    async init() {
        this.count = 0;
    }

    // Fast clicks overlap, so each click sends the count it expects.
    @Optimistic('save')
    preview(value: { count: number }) {
        this.count = value.count;
    }

    @Server({ input: input.object({ count: input.number() }) })
    save(value: { count: number }) {
        this.count = value.count;
    }

    @Client()
    increment() {
        void this.save({ count: this.count + 1 });
    }

    @Server()
    decrement() {
        this.count--;
        this.redirect('/tasks');
    }

    render(): TemplateResult | null {
        return html`
            <div>
                <h1>Counter (HTTP)</h1>
                <p>Count: ${this.count}</p>
                ${component(ButtonGroup, { label: 'Counter actions' }, html`
                    ${component(Button, { variant: 'outline', '@click': this.decrement, 'aria-label': 'Decrement' }, '-')}
                    ${component(Button, { '@click': this.increment, 'aria-label': 'Increment' }, '+')}
                `)}
            </div>
        `;
    }
}

export default CounterHttp;
