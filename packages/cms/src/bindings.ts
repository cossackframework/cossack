/** `{{ $.price }}` reads the shown entry, `$site` the public settings, and `$user` the signed-in user. */

import type { SiteSettings } from './settings';

export const BINDING_SCOPES = Object.freeze(['', 'site', 'user'] as const);
export type BindingScope = (typeof BINDING_SCOPES)[number];

export interface BindingScopes {
    readonly entry?: Readonly<Record<string, unknown>> | null;
    readonly site?: Readonly<Record<string, unknown>> | null;
    readonly user?: Readonly<Record<string, unknown>> | null;
}

const INLINE = /\{\{\s*\$([a-z]*)\.([A-Za-z_][\w-]*(?:#[\w-]+)?(?:\.[\w-]+(?:#[\w-]+)?)*)\s*\}\}/g;

export function siteBindingScope(settings: SiteSettings): Record<string, unknown> {
    return { title: settings['general.siteTitle'], tagline: settings['general.tagline'], logo: settings['general.logo'], icon: settings['general.favicon'], year: new Date().getFullYear() };
}

export function hasBinding(value: unknown): value is string {
    return typeof value === 'string' && /\{\{\s*\$[a-z]*\./.test(value);
}

export function bindingRefs(value: unknown): { scope: string; path: string }[] {
    if (typeof value !== 'string') return [];
    return [...value.matchAll(INLINE)].map(match => ({ scope: match[1]!, path: match[2]! }));
}

export function bindingPaths(value: unknown): string[] {
    return bindingRefs(value).filter(ref => ref.scope === '').map(ref => ref.path);
}

export function usesUserBinding(value: unknown): boolean {
    return bindingRefs(value).some(ref => ref.scope === 'user');
}

export function bindingProblem(value: unknown): string | undefined {
    const unknown = bindingRefs(value).find(ref => !(BINDING_SCOPES as readonly string[]).includes(ref.scope));
    return unknown ? `{{ $${unknown.scope}.${unknown.path} }} reads an unknown scope: use $ (the entry), $site or $user.` : undefined;
}

/** A segment `field#id` reads the data of the block with that ID, at any depth. */
export function bindingValue(scope: Readonly<Record<string, unknown>>, path: string): unknown {
    let current: unknown = scope;
    for (const part of path.split('.')) {
        if (current === null || current === undefined) return undefined;
        const hash = part.indexOf('#');
        if (hash > 0 && typeof current === 'object' && !Array.isArray(current)) {
            const block = blockById((current as Record<string, unknown>)[part.slice(0, hash)], part.slice(hash + 1));
            current = block ? block.data : undefined;
            continue;
        }
        if (Array.isArray(current)) { const index = Number(part); current = Number.isInteger(index) ? current[index] : undefined; continue; }
        if (typeof current !== 'object') return undefined;
        current = (current as Record<string, unknown>)[part];
    }
    return current;
}

function blockById(value: unknown, id: string): { data: unknown } | undefined {
    if (!Array.isArray(value)) return undefined;
    for (const entry of value) {
        if (!entry || typeof entry !== 'object') continue;
        const block = entry as { _id?: unknown; data?: unknown; children?: unknown };
        if (block._id === id) return { data: block.data };
        const inner = blockById(block.children, id);
        if (inner) return inner;
    }
    return undefined;
}

export function bindingText(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
    if (Array.isArray(value)) return value.map(bindingText).filter(Boolean).join(', ');
    return '';
}

export function resolveBindings(value: string, scopes: BindingScopes): string {
    return value.replace(INLINE, (_match, scope: string, path: string) => {
        const source = scope === '' ? scopes.entry : scope === 'site' ? scopes.site : scope === 'user' ? scopes.user : null;
        return source ? bindingText(bindingValue(source, path)) : '';
    });
}

export function resolveBlockBindings(data: Readonly<Record<string, unknown>>, fields: readonly string[], scopes: BindingScopes): Record<string, unknown> {
    let changed = false;
    const next: Record<string, unknown> = { ...data };
    for (const name of fields) {
        const value = data[name];
        if (!hasBinding(value)) continue;
        next[name] = resolveBindings(value, scopes);
        changed = true;
    }
    return changed ? next : { ...data };
}

export function withBinding(value: unknown, path: string): string {
    const current = typeof value === 'string' ? value : '';
    return current.trim() === '' ? `{{ $.${path} }}` : `${current}${current.endsWith(' ') ? '' : ' '}{{ $.${path} }}`;
}
