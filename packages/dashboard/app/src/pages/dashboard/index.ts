import { Cossack, Page, Server, State, type HeadValue } from '@cossackframework/core';
import { Alert, Card, CardBody, Avatar } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { administratorHint } from '#app/auth';
import { resourceCounts } from '#app/services/resources';

interface DashboardStat {
    label: string;
    value: string;
    href?: string;
}

@Page({ transport: 'http' })
export default class DashboardPage extends Cossack {
    @State() userName = '';
    @State() userEmail = '';
    @State() userAvatar: string | null = null;
    @State() stats: DashboardStat[] = [];
    @State() hint: string | null = null;

    head(): HeadValue {
        return { title: __('Dashboard') };
    }

    @Server()
    async init() {
        const user = this.user;
        if (user) {
            this.userName = user.name;
            this.userEmail = user.email;
            this.userAvatar = user.avatar;
            const roleNames = user.roles?.map((r) => r.name) ?? [];
            this.stats = [
                ...(await resourceCounts(user)).map(({ label, value, href }) => ({ label, value: String(value), href })),
                { label: __('Role'), value: roleNames.length ? roleNames.map((n) => (n.charAt(0).toUpperCase() + n.slice(1)).replace(/_/g, ' ')).join(', ') : __('None') },
            ];
            if (!roleNames.length) this.hint = await administratorHint();
        }
    }

    render() {
        return html`
            <div class="space-y-8">
                <div>
                    <h1 class="text-2xl font-bold text-foreground">${__('Dashboard')}</h1>
                    <p class="mt-1 text-sm text-muted-foreground">${__('Welcome back')}.</p>
                </div>

                ${this.hint ? component(Alert, {}, this.hint) : null}

                ${component(Card, {}, component(CardBody, {}, html`
                    <div class="flex items-center gap-4">
                        ${component(Avatar, { src: this.userAvatar ?? undefined, alt: this.userName, size: 56 })}
                        <div>
                            <div class="text-lg font-semibold text-foreground">${this.userName}</div>
                            <div class="text-sm text-muted-foreground">${this.userEmail}</div>
                        </div>
                    </div>
                `))}

                <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    ${this.stats.map((stat) => html`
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
