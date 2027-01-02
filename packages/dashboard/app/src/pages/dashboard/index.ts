import { Cossack, Page, server$, type HeadValue } from '@cossackframework/core';
import { Alert, Card, CardBody, Avatar } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { administratorHint } from '#app/auth';
import { resourceCounts } from '#app/services/resources';

interface DashboardStat {
    label: string;
    value: string;
    href?: string;
}

interface Overview {
    name: string;
    email: string;
    avatar: string | null;
    stats: DashboardStat[];
    hint: string | null;
}

const NOTHING: Overview = { name: '', email: '', avatar: null, stats: [], hint: null };

@Page({ transport: 'http' })
export default class DashboardPage extends Cossack {
    overview = server$(async (): Promise<Overview> => {
        const user = this.user;
        if (!user) return NOTHING;
        const roleNames = user.roles?.map((r) => r.name) ?? [];
        return {
            name: user.name,
            email: user.email,
            avatar: user.avatar,
            stats: [
                ...(await resourceCounts(user)).map(({ label, value, href }) => ({ label, value: String(value), href })),
                { label: __('Role'), value: roleNames.length ? roleNames.map((n) => (n.charAt(0).toUpperCase() + n.slice(1)).replace(/_/g, ' ')).join(', ') : __('None') },
            ],
            hint: roleNames.length ? null : await administratorHint(),
        };
    }, { initial: NOTHING });

    head(): HeadValue {
        return { title: __('Dashboard') };
    }

    render() {
        const { name, email, avatar, stats, hint } = this.overview;
        return html`
            <div class="space-y-8">
                <div>
                    <h1 class="text-2xl font-bold text-foreground">${__('Dashboard')}</h1>
                    <p class="mt-1 text-sm text-muted-foreground">${__('Welcome back')}.</p>
                </div>

                ${hint ? component(Alert, {}, hint) : null}

                ${component(Card, {}, component(CardBody, {}, html`
                    <div class="flex items-center gap-4">
                        ${component(Avatar, { src: avatar ?? undefined, alt: name, size: 56 })}
                        <div>
                            <div class="text-lg font-semibold text-foreground">${name}</div>
                            <div class="text-sm text-muted-foreground">${email}</div>
                        </div>
                    </div>
                `))}

                <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    ${stats.map((stat) => html`
                        ${component(Card, {}, component(CardBody, {}, html`
                            <p class="text-sm text-muted-foreground">${stat.href ? html`<a href=${stat.href} class="text-muted-foreground no-underline hover:text-primary">${stat.label}</a>` : stat.label}</p>
                            <p class="text-2xl font-bold text-foreground mt-1">${stat.value}</p>
                        `))}
                    `)}
                </div>
            </div>
        `;
    }
}
