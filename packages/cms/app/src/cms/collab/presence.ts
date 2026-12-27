import { component, html, type TemplateResult } from '@cossackframework/renderer';
import { Avatar } from '@cossackframework/ui';
import type { Participant } from '@cossackframework/cms/internal';

export interface Someone {
    readonly user: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly color: string;
}

export function distinct<T extends Someone>(people: Iterable<T>): T[] {
    const seen = new Map<string, T>();
    for (const person of people) if (!seen.has(person.user)) seen.set(person.user, person);
    return [...seen.values()];
}

export function namesOf(people: readonly Someone[]): string {
    return people.map(person => person.name).join(', ');
}

export function avatar(person: Someone, size: number): TemplateResult {
    return component(Avatar, { src: person.avatar ?? undefined, alt: person.name, size, style: `background: ${person.color}; color: #fff` });
}

export function avatarStack(people: readonly Someone[], options: { size?: number; max?: number; label: string; self?: string }): TemplateResult | null {
    const list = distinct(people);
    if (!list.length) return null;
    const size = options.size ?? 24;
    const max = options.max ?? 3;
    const shown = list.slice(0, max);
    const rest = list.length - shown.length;
    const names = list.map(person => person.user === options.self ? `${person.name} (${__('you')})` : person.name).join(', ');
    return html`<span class="inline-flex items-center" role="img" aria-label=${`${options.label}: ${names}`} title=${names} data-presence=${list.length}>
        ${shown.map((person, index) => html`<span class=${`inline-flex rounded-full bg-background ${index ? '-ml-1.5' : ''}`} style=${`box-shadow: 0 0 0 2px ${person.color}; z-index: ${shown.length - index}`} data-presence-user=${person.user}>
            ${avatar(person, size)}</span>`)}
        ${rest > 0 ? html`<span class="-ml-1.5 inline-flex items-center justify-center rounded-full border border-border bg-muted px-1 text-[10px] font-medium text-foreground" style=${`min-width: ${size}px; height: ${size}px`}>+${rest}</span>` : null}
    </span>`;
}

export function presenceChip(people: readonly Someone[], what: string): TemplateResult | null {
    const list = distinct(people);
    if (!list.length) return null;
    const first = list[0]!;
    const label = list.length === 1 ? `${first.name} ${what}` : `${first.name} +${list.length - 1} ${what}`;
    return html`<span class="inline-flex items-center gap-1 rounded-full border bg-background py-0.5 pl-0.5 pr-1.5 text-[10px] font-medium leading-none text-foreground" style=${`border-color: ${first.color}`} data-presence-chip=${list.map(person => person.user).join(' ')}>
        ${avatar(first, 14)}${label}</span>`;
}

export function presenceOutline(people: readonly Someone[]): string {
    const first = distinct(people)[0];
    return first ? `box-shadow: 0 0 0 2px ${first.color}; border-radius: 0.5rem;` : '';
}

export function onTab(participants: readonly Participant[], tab: string, self: string): Participant[] {
    return participants.filter(participant => participant.user !== self && participant.tabs.includes(tab));
}
