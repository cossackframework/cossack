import { html, type TemplateResult } from '@cossackframework/renderer';

function screenPanel(id: string, title: string, body: TemplateResult): TemplateResult {
    return html`<div id=${id} popover="auto" aria-labelledby=${`${id}-title`} class="fixed inset-auto bottom-12 right-3 m-0 w-[min(26rem,calc(100vw-1.5rem))] rounded-lg border border-border bg-popover p-4 text-sm text-popover-foreground shadow-lg">
        <h2 id=${`${id}-title`} class="mb-2 text-sm font-semibold text-foreground">${title}</h2>
        <div class="space-y-2 text-muted-foreground [&_a]:text-primary [&_a]:hover:underline [&_b]:font-medium [&_b]:text-foreground">${body}</div>
    </div>`;
}

export function screenHelp(body: TemplateResult): TemplateResult {
    return screenPanel('screen-help', __('Help'), body);
}

export function screenOptions(body: TemplateResult): TemplateResult {
    return screenPanel('screen-options', __('Screen options'), body);
}

export interface ScreenPreferences {
    hidden: string[];
    perPage: number;
}

export const PER_PAGE = { min: 1, max: 100 } as const;

export function screenCookie(screen: string): string {
    return `cs-screen-${screen.replace(/[^a-z0-9-]/gi, '_')}`;
}

export function screenPreferences(value: string | undefined, defaults: ScreenPreferences): ScreenPreferences {
    let parsed: unknown;
    for (const text of [value, safeDecode(value)]) {
        try { parsed = JSON.parse(text ?? ''); break; } catch { }
    }
    const saved = parsed && typeof parsed === 'object' ? parsed as Partial<Record<keyof ScreenPreferences, unknown>> : {};
    const hidden = Array.isArray(saved.hidden) ? saved.hidden.filter((id): id is string => typeof id === 'string' && id.length <= 100).slice(0, 50) : defaults.hidden;
    return { hidden, perPage: clampPerPage(saved.perPage, defaults.perPage) };
}

export function clampPerPage(value: unknown, fallback: number): number {
    const number = Math.trunc(Number(value));
    return Number.isFinite(number) && number > 0 ? Math.min(Math.max(number, PER_PAGE.min), PER_PAGE.max) : fallback;
}

export function saveScreenPreferences(screen: string, preferences: ScreenPreferences): void {
    if (typeof document === 'undefined') return;
    try {
        document.cookie = `${screenCookie(screen)}=${encodeURIComponent(JSON.stringify(preferences))}; Path=/dashboard; Max-Age=31536000; SameSite=Lax`;
    } catch { }
}

function safeDecode(value: string | undefined): string | undefined {
    try { return value === undefined ? undefined : decodeURIComponent(value); } catch { return undefined; }
}
