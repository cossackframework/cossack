import { Cossack, Page, ClientState, Client, Server, State, Debounce, Throttle, RateLimit } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { html, component } from '@cossackframework/renderer';
import { Button, Card, Input, Typography } from '@cossackframework/ui';

@Page({
    transport: 'http',
})
export default class DebounceDemo extends Cossack {
    @ClientState()
    apiCalls: number = 0;

    @ClientState()
    lastQuery: string = '';

    @ClientState()
    rawKeystrokes: number = 0;

    @ClientState()
    throttleClicks: number = 0;

    @State()
    serverApiCalls: number = 0;

    @State()
    serverLastQuery: string = '';

    @State()
    serverResults: string[] = [];

    @ClientState()
    serverKeystrokes: number = 0;

    // @Debounce runs in the browser and can be skipped. @RateLimit runs on the server.
    @State()
    saveAttempts: number = 0;

    @Client()
    requestSave() {
        this.guardedSave();
    }

    @Server()
    @RateLimit({ window: 10_000, max: 3 })
    async guardedSave() {
        this.saveAttempts++;
    }

    @Client()
    handleInput(e: InputEvent) {
        this.rawKeystrokes++;
        this.search((e.target as HTMLInputElement).value);
    }

    @Client()
    @Debounce(500)
    search(query: string) {
        this.apiCalls++;
        this.lastQuery = query;
        console.log('[DebounceDemo] client search API called with:', query);
    }

    @Client()
    handleServerInput(e: InputEvent) {
        this.serverKeystrokes++;
        this.searchServer((e.target as HTMLInputElement).value);
    }

    @Server({ input: input.args(input.string({ maxLength: 200 })) })
    @Debounce(500)
    async searchServer(query: string) {
        this.serverApiCalls++;
        this.serverLastQuery = query;
        const pool = [
            'apple', 'apricot', 'banana', 'blueberry', 'cherry',
            'date', 'elderberry', 'fig', 'grape', 'kiwi',
        ];
        const q = query.trim().toLowerCase();
        this.serverResults = q ? pool.filter((fruit) => fruit.includes(q)) : pool;
    }

    @Client()
    @Throttle(1000)
    countedClick() {
        this.throttleClicks++;
        console.log('[DebounceDemo] throttled click registered');
    }

    render() {
        return html`
            <div class="p-5 border-2 border-dashed border-gray-300 m-5">
                ${component(Typography, { variant: 'h1' }, 'Debounce & Throttle Demo')}
                <p>
                    <code>@Debounce(ms)</code> coalesces rapid calls into a single trailing
                    invocation; <code>@Throttle(ms)</code> runs at most once per window.
                </p>

                <div class="grid grid-cols-[repeat(auto-fit,minmax(250px,1fr))] gap-5 mt-5">
                    ${component(Card, { padding: 'default' }, html`
                        <h3>@Debounce(500) search</h3>
                        ${component(Input, {
                            '@input': this.handleInput,
                            placeholder: 'Type to search...',
                        })}
                        <p class="mt-2">Keystrokes: <strong>${this.rawKeystrokes}</strong></p>
                        <p>API calls: <strong class="text-blue-800 text-[1.5em]">${this.apiCalls}</strong></p>
                        <p>Last query: <strong>${this.lastQuery || '—'}</strong></p>
                    `)}

                    ${component(Card, { padding: 'default' }, html`
                        <h3>@Server() @Debounce(500) search</h3>
                        ${component(Input, {
                            '@input': this.handleServerInput,
                            placeholder: 'Type to query the server...',
                        })}
                        <p class="mt-2">Keystrokes: <strong>${this.serverKeystrokes}</strong></p>
                        <p>Server API calls: <strong class="text-purple-800 text-[1.5em]">${this.serverApiCalls}</strong></p>
                        <p>Last server query: <strong>${this.serverLastQuery || '—'}</strong></p>
                        <p class="mt-2">Results:</p>
                        <ul class="list-disc list-inside text-sm text-purple-900">
                            ${this.serverResults.map((fruit) => html`<li>${fruit}</li>`)}
                        </ul>
                    `)}

                    ${component(Card, { padding: 'default' }, html`
                        <h3>@Throttle(1000) click</h3>
                        ${component(Button, { '@click': this.countedClick }, 'Smash me')}
                        <p class="mt-2">Registered clicks (max 1/sec):</p>
                        <strong class="text-[2em] text-green-800">${this.throttleClicks}</strong>
                    `)}

                    ${component(Card, { padding: 'default' }, html`
                        <h3>@Server() @RateLimit(max:3 / 10s)</h3>
                        ${component(Button, { variant: 'destructive', '@click': this.requestSave }, 'Save (server)')}
                        <p class="mt-2">Successful server saves (3 per 10s, then 429):</p>
                        <strong class="text-[2em] text-red-800">${this.saveAttempts}</strong>
                        <p class="text-xs text-gray-600 mt-1">
                            Unlike client debounce, this is enforced server-side —
                            a malicious client cannot bypass it.
                        </p>
                    `)}
                </div>

                <p class="mt-5 italic text-gray-500">
                    Tip: type quickly and watch <em>API calls</em> stay far below
                    <em>Keystrokes</em>; the purple card does the same against a real
                    <code>@Server</code> RPC (debounced on the client, so the server sees
                    one request per pause); spam the button and watch
                    <em>Registered clicks</em> tick at most once per second.
                </p>
            </div>
        `;
    }
}
