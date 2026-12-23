import { Cossack, Page, State, Server, HeadContext, HeadValue } from '@cossackframework/core';
import { html, type TemplateResult, component } from '@cossackframework/renderer';
import { cache } from '@/cache';
import { Alert, Button, Typography } from '@cossackframework/ui';

@Page({
    transport: 'http',
})
export default class CacheExample extends Cossack {
    @State()
    private storedAt: string = '';

    @State()
    private cachedAt: string = '';

    @State()
    private readAt: string = '';

    @State()
    private cacheHit: boolean = false;

    @State()
    private elapsedMs: number = 0;

    head(_context: HeadContext): HeadValue {
        return {
            title: 'Cache Example',
            description: 'Demonstrates the server-side cache facade — caches a datetime, delays, then reads it back.',
        };
    }

    @Server()
    async runCacheTest() {
        const writeTime = new Date();
        this.storedAt = writeTime.toISOString();
        await cache.set('cache-example:datetime', writeTime.toISOString(), 60_000);

        const delayMs = 3000;
        const start = Date.now();
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        this.elapsedMs = Date.now() - start;

        const readTime = new Date();
        this.readAt = readTime.toISOString();
        const cached = await cache.get<string>('cache-example:datetime');
        this.cachedAt = cached ?? '(miss — cache returned undefined)';

        this.cacheHit = cached === writeTime.toISOString();
    }

    private row(label: string, value: unknown): TemplateResult {
        return html`
            <tr>
                <td class="border border-gray-300 px-3 py-1.5 font-mono text-sm text-gray-600">${label}</td>
                <td class="border border-gray-300 px-3 py-1.5 font-mono text-sm">${String(value)}</td>
            </tr>
        `;
    }

    render(): TemplateResult {
        const ran = this.storedAt !== '';
        return html`
            <div>
                ${component(Typography, { variant: 'h1' }, 'Cache Example')}
                <p class="mb-4 text-gray-600">
                    This demo caches the current datetime using the default in-memory store,
                    waits ~3 seconds, then reads it back. If the cache works, the read value
                    is the <em>original</em> timestamp — proving the value was stored and
                    retrieved, not recomputed.
                </p>

                ${component(Button, {
                    '@click': this.runCacheTest,
                    disabled: !!this.loading['runCacheTest'],
                }, this.loading['runCacheTest'] ? 'Running...' : 'Run cache test')}

                ${ran
                    ? html`
                        <h2 class="text-lg font-semibold mt-6 mb-2">Result</h2>
                        ${component(Alert, { variant: this.cacheHit ? 'success' : 'destructive', class: 'mb-4' }, html`
                            <strong>${this.cacheHit ? '✓ Cache works' : '✗ Cache miss'}</strong>
                            — ${this.cacheHit
                                ? 'the cached value matched the original write; it was served from the cache.'
                                : 'the cached value did not match (or was missing).'}
                        `)}

                        <table class="border-collapse mb-4">
                            <tbody>
                                ${this.row('Written to cache at', this.storedAt)}
                                ${this.row('Read from cache at', this.cachedAt)}
                                ${this.row('Actual current time at read', this.readAt)}
                                ${this.row('Artificial delay', `${this.elapsedMs}ms`)}
                            </tbody>
                        </table>

                        <p class="text-sm text-gray-500">
                            Notice the "read from cache" time equals the "written" time (not the
                            current time) — the value was served from the cache rather than
                            recomputed. See <a href="/docs/cache.md" class="text-blue-500 underline">the cache docs</a>
                            for configuration and other backends (KV, Durable Object, database).
                        </p>
                    `
                    : html`<p class="mt-4 text-gray-400">Click "Run cache test" to begin.</p>`}
            </div>
        `;
    }
}
