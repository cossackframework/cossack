import { component, html, type TemplateResult } from '@cossackframework/renderer';
import {
    Cossack,
    Page,
    State,
    Task,
    Client,
    ClientState,
    HeadContext,
    HeadValue,
} from '@cossackframework/core';
import { Button, Input, Label, Typography } from '@cossackframework/ui';

/** @Task with `track` runs when a listed field changes. Without `track` it runs on every change. */
@Page({ transport: 'http' })
export default class TaskTrackerDemo extends Cossack {
    @State()
    name = 'World';

    @State()
    theme = 'light';

    @State()
    form = {
        email: '',
        password: '',
    };

    @ClientState()
    untrackedCount = 0;

    @ClientState()
    trackedNameCount = 0;

    @ClientState()
    trackedFormCount = 0;

    @ClientState()
    cleanupCount = 0;

    @ClientState()
    cleanupLog: string[] = [];

    @ClientState()
    timerActive = false;

    public head(_context: HeadContext): HeadValue {
        return { title: 'Task Tracker Demo' };
    }

    @Task()
    untrackedTask() {
        this.untrackedCount++;
    }

    @Task({ track: ['name'] })
    trackedNameTask() {
        this.trackedNameCount++;
    }

    @Task({ track: ['form'] })
    trackedFormTask() {
        this.trackedFormCount++;
    }

    @Task({ track: ['name'] })
    cleanupTask() {
        this.cleanupCount++;
        this.timerActive = true;
        this.cleanupLog = [
            `run #${this.cleanupCount} started for "${this.name}"`,
            ...this.cleanupLog,
        ].slice(0, 6);
        return () => {
            this.timerActive = false;
            this.cleanupLog = [
                `cleanup ran (after run #${this.cleanupCount})`,
                ...this.cleanupLog,
            ].slice(0, 6);
        };
    }

    @Client()
    setName(value: string) {
        this.name = value;
    }

    @Client()
    toggleTheme() {
        this.theme = this.theme === 'light' ? 'dark' : 'light';
    }

    @Client()
    setEmail(value: string) {
        this.form = { ...this.form, email: value };
    }

    @Client()
    setPassword(value: string) {
        this.form = { ...this.form, password: value };
    }

    @Client()
    resetCounts() {
        this.untrackedCount = 0;
        this.trackedNameCount = 0;
        this.trackedFormCount = 0;
        this.cleanupCount = 0;
        this.cleanupLog = [];
    }

    render(): TemplateResult {
        return html`
            <div class="max-w-3xl mx-auto">
                ${component(Typography, { variant: 'h1' }, 'Task Tracker Demo')}
                <p class="text-gray-600 mb-6">
                    <code>@Task(&#123; track: [...] &#125;)</code> runs a task only when its
                    tracked dependencies change, plus once on mount. Tasks may also
                    <code>return</code> a cleanup function (React
                    <code>useEffect</code> style).
                </p>

                <!-- Controls -->
                <section class="mb-8 space-y-4">
                    <div>
                        ${component(Label, {}, html`
                            Name (tracked by <code>trackedNameTask</code> and <code>cleanupTask</code>)
                        `)}
                        ${component(Input, {
                            type: 'text', '.value': this.name,
                            '@input': (e: Event) => this.setName((e.target as HTMLInputElement).value),
                        })}
                    </div>

                    <div>
                        <label class="block text-sm font-medium text-gray-700 mb-1">
                            Theme: <strong>${this.theme}</strong> — unrelated to any tracked task
                        </label>
                        ${component(Button, { variant: 'secondary', '@click': this.toggleTheme },
                            'Toggle theme (should NOT fire tracked tasks)')}
                    </div>

                    <div class="grid grid-cols-2 gap-4">
                        <div>
                            ${component(Label, {}, html`
                                form.email (a part of <code>form</code>, tracked by <code>trackedFormTask</code>)
                            `)}
                            ${component(Input, {
                                type: 'text', '.value': this.form.email,
                                '@input': (e: Event) => this.setEmail((e.target as HTMLInputElement).value),
                            })}
                        </div>
                        <div>
                            ${component(Label, {}, html`
                                form.password (the same field of the class, so it also runs <code>trackedFormTask</code>)
                            `)}
                            ${component(Input, {
                                type: 'text', '.value': this.form.password,
                                '@input': (e: Event) => this.setPassword((e.target as HTMLInputElement).value),
                            })}
                        </div>
                    </div>
                </section>

                <!-- Run counters -->
                <section class="mb-8">
                    <div class="flex items-center justify-between mb-3">
                        <h2 class="text-xl font-semibold">Run counts</h2>
                        ${component(Button, { variant: 'outline', size: 'sm', '@click': this.resetCounts }, 'Reset')}
                    </div>
                    <p class="text-sm text-gray-500 mb-3">
                        Each started at <code>1</code> from the mount run. Change the inputs
                        above and watch which counters move.
                    </p>
                    <div class="space-y-2">
                        ${this.renderCounter(
                            '@Task() — no track (runs on EVERY change)',
                            this.untrackedCount,
                            'bg-gray-100',
                        )}
                        ${this.renderCounter(
                            "@Task({ track: ['name'] })",
                            this.trackedNameCount,
                            'bg-blue-50',
                        )}
                        ${this.renderCounter(
                            "@Task({ track: ['form'] })",
                            this.trackedFormCount,
                            'bg-green-50',
                        )}
                        ${this.renderCounter(
                            "@Task({ track: ['name'] }) with cleanup()",
                            this.cleanupCount,
                            'bg-purple-50',
                            this.timerActive ? '● active' : '○ cleaned up',
                        )}
                    </div>
                </section>

                <!-- Cleanup log -->
                <section class="mb-8">
                    <h2 class="text-xl font-semibold mb-3">Cleanup log</h2>
                    <p class="text-sm text-gray-500 mb-3">
                        Editing <strong>Name</strong> re-runs <code>cleanupTask</code>; the
                        previous run's returned function fires first (React
                        <code>useEffect</code> style). The final cleanup runs on unmount.
                    </p>
                    ${this.cleanupLog.length === 0
                        ? html`<p class="text-sm text-gray-400 italic">No cleanups yet.</p>`
                        : html`
                              <ul class="font-mono text-xs space-y-1 bg-gray-900 text-gray-100 p-4 rounded">
                                  ${this.cleanupLog.map(
                                      (line) => html`<li>${line}</li>`,
                                  )}
                              </ul>
                          `}
                </section>
            </div>
        `;
    }

    private renderCounter(
        label: string,
        count: number,
        bg: string,
        badge?: string,
    ): TemplateResult {
        return html`
            <div class="flex items-center justify-between ${bg} rounded px-4 py-2">
                <code class="text-sm">${label}</code>
                <div class="flex items-center gap-3">
                    ${badge
                        ? html`<span class="text-xs text-gray-500">${badge}</span>`
                        : null}
                    <span class="font-bold text-lg tabular-nums">${count}</span>
                </div>
            </div>
        `;
    }
}
