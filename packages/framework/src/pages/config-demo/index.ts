import { Cossack, Page, State, Server, HeadContext, HeadValue } from '@cossackframework/core';
import { html, type TemplateResult, component } from '@cossackframework/renderer';

@Page({
    transport: 'http',
})
export default class ConfigDemo extends Cossack {
    @State()
    private appName: string = '';

    @State()
    private appEnv: string = '';

    @State()
    private appUrl: string = '';

    @State()
    private appDebug: boolean = false;

    @State()
    private timezone: string = '';

    @State()
    private locale: string = '';

    @State()
    private fallbackLocale: string = '';

    @State()
    private hasSecret: boolean = false;

    head(_context: HeadContext): HeadValue {
        return {
            title: 'Config Demo',
            description: 'Shows values that config() reads for each request.',
        };
    }

    @Server()
    async init() {
        this.appName = config('app.name');
        this.appEnv = config('app.env', 'production');
        this.appUrl = config('app.url');
        this.appDebug = config('app.debug', false);
        this.timezone = config('app.timezone', 'UTC');
        this.locale = config('app.locale', 'en');
        this.fallbackLocale = config('app.fallback_locale', 'en');

        this.hasSecret = config('app.key').length >= 16;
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
                    Values below are read from <code>src/config/app.ts</code> via <code>config()</code>,
                    for each request.
                </p>

                <h2 class="text-lg font-semibold mt-6 mb-2">config() — config tree</h2>
                <table class="border-collapse">
                    <tbody>
                        ${this.row("config('app.name')", this.appName)}
                        ${this.row("config('app.env')", this.appEnv)}
                        ${this.row("config('app.url')", this.appUrl)}
                        ${this.row("config('app.debug')", this.appDebug)}
                        ${this.row("config('app.timezone')", this.timezone)}
                        ${this.row("config('app.locale')", this.locale)}
                        ${this.row("config('app.fallback_locale')", this.fallbackLocale)}
                        ${this.row("config('app.key')", this.hasSecret ? '✓ set (min 16 chars)' : '✗ not set or too short')}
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
