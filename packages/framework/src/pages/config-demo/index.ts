import { Cossack, Page, server$, HeadContext, HeadValue } from '@cossackframework/core';
import { html, type TemplateResult, component } from '@cossackframework/renderer';
import { config, env } from '@/config';

@Page({
    transport: 'http',
})
export default class ConfigDemo extends Cossack {
    settings = server$(() => ({
        appName: config('app.name'),
        appEnv: config('app.env', 'production'),
        appUrl: config('app.url'),
        appDebug: config('app.debug', false),
        timezone: config('app.timezone', 'UTC'),
        locale: config('app.locale', 'en'),
        fallbackLocale: config('app.fallback_locale', 'en'),
        hasSecret: env('APP_SECRET').length >= 16,
        rawBinding: env('SOME_BINDING', '(not set)'),
    }), { initial: null });

    head(_context: HeadContext): HeadValue {
        return {
            title: 'Config Demo',
            description: 'Demonstrates config() and env() helpers for reading per-request configuration values.',
        };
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
        return html`
            <div>
                <h1 class="text-2xl font-bold mb-2">Configuration Demo</h1>
                <p class="mb-4 text-gray-600">
                    Values below are read from <code>src/config/app.ts</code> via <code>config()</code>
                    and from <code>c.env</code> via <code>env()</code>. They resolve per-request on the
                    server using AsyncLocalStorage.
                </p>

                <h2 class="text-lg font-semibold mt-6 mb-2">config() — config tree</h2>
                <table class="border-collapse">
                    <tbody>
                        ${this.row("config('app.name')", this.settings?.appName)}
                        ${this.row("config('app.env')", this.settings?.appEnv)}
                        ${this.row("config('app.url')", this.settings?.appUrl)}
                        ${this.row("config('app.debug')", this.settings?.appDebug)}
                        ${this.row("config('app.timezone')", this.settings?.timezone)}
                        ${this.row("config('app.locale')", this.settings?.locale)}
                        ${this.row("config('app.fallback_locale')", this.settings?.fallbackLocale)}
                    </tbody>
                </table>

                <h2 class="text-lg font-semibold mt-6 mb-2">env() — raw bindings</h2>
                <table class="border-collapse">
                    <tbody>
                        ${this.row("env('APP_SECRET')", this.settings?.hasSecret ? '✓ set (min 16 chars)' : '✗ not set or too short')}
                        ${this.row("env('SOME_BINDING', '(not set)')", this.settings?.rawBinding)}
                    </tbody>
                </table>

                <p class="mt-6 text-sm text-gray-500">
                    Config files are server-only — they never ship to the client bundle.
                    See <a href="/docs/config.md" class="text-blue-500 underline">the config docs</a> for details.
                </p>
            </div>
        `;
    }
}
