import { networkAdminIds } from '#app/cms/network-accounts';
import { Cossack, Page, server$, type HeadValue } from '@cossackframework/core';
import { Card, CardBody } from '@cossackframework/ui';
import { html, component } from '@cossackframework/renderer';
import { linkButton, notice, pageHeader } from '#app/cms/ui';
import { requireNetworkAdmin } from '#app/cms/guards';
import { network } from '#app/cms/network-ui';

@Page({ transport: 'http', middlewares: [requireNetworkAdmin()] })
export default class NetworkHome extends Cossack {
    overview = server$(async () => {
        const net = network(this.c);
        const { name } = await net.settings();
        const [active, archived, deleted] = await Promise.all((['active', 'archived', 'deleted'] as const).map(async status => (await net.sites.list({ status, limit: 1 })).total));
        return { name, active: active + 1, inactive: archived + deleted, accounts: await net.main.users.count(), admins: (await networkAdminIds()).size, canAdd: net.canAddSites };
    }, { initial: { name: '', active: 0, inactive: 0, accounts: 0, admins: 0, canAdd: false } });

    head(): HeadValue {
        return { title: 'Network' };
    }

    render() {
        const { name, active, inactive, accounts, admins, canAdd } = this.overview;
        const stat = (label: string, value: number, href: string) => component(Card, {}, component(CardBody, { class: 'space-y-1' }, html`
            <p class="text-sm text-muted-foreground">${label}</p>
            <a href=${href} class="text-2xl font-semibold text-foreground no-underline">${value}</a>`));
        return html`<div class="max-w-5xl space-y-6">
            ${pageHeader(name || __('Network'), { description: __('Every site in this network, and the accounts that sign in to them.'), actions: canAdd ? linkButton(__('Add site'), '/dashboard/network/sites/new') : null })}
            ${canAdd ? null : notice(__('Sites need their own databases: files beside the main one on Node, or ROMEDB_SITES_URL and ROMEDB_SITES_TOKEN (a RomeDB organization). Until then the network is this site only.'))}
            <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                ${stat(__('Active sites'), active, '/dashboard/network/sites')}
                ${stat(__('Archived or deleted'), inactive, '/dashboard/network/sites?status=archived')}
                ${stat(__('Accounts'), accounts, '/dashboard/network/users')}
                ${stat(__('Network admins'), admins, '/dashboard/network/users?admins=1')}
            </div>
            <ul class="space-y-1 text-sm">
                <li><a class="text-primary" href="/dashboard/network/plugins">${__('Plugins')}</a> — ${__('plugins active on every site, available to each site, or hidden.')}</li>
                <li><a class="text-primary" href="/dashboard/network/themes">${__('Themes')}</a> — ${__('the themes sites may choose.')}</li>
                <li><a class="text-primary" href="/dashboard/network/updates">${__('Updates')}</a> — ${__('sites with schema steps to apply after a deploy.')}</li>
                <li><a class="text-primary" href="/dashboard/settings#settings-network">${__('Settings')}</a> — ${__('the network name, the address new sites start at, and turning the network off.')}</li>
            </ul>
        </div>`;
    }
}
