import { createRomeDB } from '@cossackframework/romedb';
import { getRequestContext } from '@cossackframework/core';
import { cloudflarePurger, CmsNetwork, createCMS, stripePayments, type CachePurger, type CmsHost, type NetworkSite } from '@cossackframework/cms/server';
import { cmsReconcilers, DEFAULT_RESERVED_PATHS, MAIN_SITE, prefixedStorage, type PluginRunner } from '@cossackframework/cms/server/internal';
import type { CmsStorage } from '@cossackframework/cms/storage';
import { aiProvider, type AiBindings } from './ai';
import { DEFAULT_UPDATES_URL, type IconStyleName, type Principal } from '@cossackframework/cms';
import { DEFAULT_UPDATES_CHANNEL } from '@cossackframework/cms/internal';
import { plugins } from '@cossackframework/framework/plugins';
import { modules, options as projectOptions, resources, storage as projectStorage } from '@/cms.config';
import { announceNoteEvent } from './notes-announce';
import { reservedRouteSegments } from './reserved-paths';
import { requestCallsSignal } from './request-calls';
import { devMailTransport, markMailKeptOnly } from './dev-mail';
import { ormPeople } from './people';
import { tenantSites } from './sites';
import { accounts, asMainAccount, withTenant } from '../tenants';
import { TenantMember } from '@cossackframework/database/tables';
// The full pages registry would import this module again through the layouts.
import pageFiles from 'virtual:cossack-page-files';

/** The project's storage reads its own bindings in addition to these. */
export interface CmsBindings extends AiBindings {
    STRIPE_SECRET_KEY?: string;
    STRIPE_WEBHOOK_SECRET?: string;
    STRIPE_API_URL?: string;
    APP_URL?: string;
    EMAIL?: { send(message: { to: string; from: string; subject: string; text: string; html?: string; replyTo?: string }): Promise<unknown> };
    MAIL_FROM?: string;
    /** Needs Zone → Cache Purge, and Zone → Zone Read when no zone ID is set. */
    CLOUDFLARE_API_TOKEN?: string;
    CLOUDFLARE_ZONE_ID?: string;
    CLOUDFLARE_API_URL?: string;
    /** For GitHub: https://api.github.com/repos/<owner>/<repository>/dispatches */
    CMS_UPDATE_HOOK_URL?: string;
    /** Sent as a bearer token. On GitHub it needs Contents: read and write. */
    CMS_UPDATE_HOOK_TOKEN?: string;
}

declare module 'hono' {
    interface ContextVariableMap {
        cms: CmsHost;
        site: NetworkSite;
        network: CmsNetwork;
        principal: Principal;
        'cms.cacheTags'?: readonly string[];
        'cms.memo'?: Map<string, Promise<unknown>>;
        'cms.iconStyle'?: IconStyleName;
        'cms.palette'?: string;
    }
}

let current: { key: string; network: CmsNetwork } | undefined;
const networkUpdates = new WeakMap<CmsNetwork, { check: boolean; url: string; channel: string }>();
export function updateSettingsOf(network: CmsNetwork): { check: boolean; url: string; channel: string } | undefined {
    return networkUpdates.get(network);
}

export function updateSettings(env: CmsBindings): { check: boolean; url: string; channel: string } {
    const project = typeof projectOptions === 'function' ? projectOptions(env as Record<string, unknown>, { id: MAIN_SITE }) : projectOptions;
    return { check: project.updates?.check !== false, url: project.updates?.url || DEFAULT_UPDATES_URL, channel: project.updates?.channel || DEFAULT_UPDATES_CHANNEL };
}
let pluginRunner: PluginRunner | null = null;

/** Call this before the first request. */
export function setPluginRunner(runner: PluginRunner | null): void {
    pluginRunner = runner;
    current = undefined;
}

let pagesPurger: () => CachePurger | null = () => null;

/** Call this before the first request. */
export function setPagesPurger(purger: () => CachePurger | null): void {
    pagesPurger = purger;
    current = undefined;
}

export function networkFor(env: CmsBindings): CmsNetwork {
    const store = projectStorage as CmsStorage<unknown>;
    const connection = store.databaseConnection(env);
    const key = `${connection.url}\n${connection.token ?? ''}`;
    if (current?.key !== key) {
        // On Workers a database call cannot outlive its request, so abort it with the request.
        const calls = store.cancelsRequestIo ? { requestSignal: requestCallsSignal } : {};
        const db = createRomeDB({ ...connection, pending: store.pendingWrites(env), reconcilers: cmsReconcilers(), ...calls });
        const storage = store.mediaStorage(env);
        const images = store.imageTransformer(env);
        const mail = env.EMAIL;
        const ai = aiProvider(env);
        const payments = env.STRIPE_SECRET_KEY?.trim() ? stripePayments({ secretKey: env.STRIPE_SECRET_KEY.trim(), ...(env.STRIPE_WEBHOOK_SECRET ? { webhookSecret: env.STRIPE_WEBHOOK_SECRET } : {}), ...(env.STRIPE_API_URL ? { api: env.STRIPE_API_URL } : {}) }) : null;
        const multisite = store.siteDatabase(env, MAIN_SITE) !== null;
        const directory = store.siteDirectory(env);
        const webhookFetch = store.webhookFetch;
        const network: CmsNetwork = new CmsNetwork({
            db,
            networkHost: () => urlOf(env.APP_URL)?.host,
            ...(multisite ? { open: site => createRomeDB({ ...store.siteDatabase(env, site.database)!, pending: store.pendingWrites(env, site.database), reconcilers: cmsReconcilers(), ...calls }) } : {}),
            ...(directory ? { directory } : {}),
            hostUrl: host => siteUrl(env, { host })!,
            sites: tenantSites,
            inSite: (site, work) => site.id === MAIN_SITE ? asMainAccount(() => accounts(work)) : withTenant({ id: site.id, slug: site.id, name: site.name ?? site.id, database: site.database, status: 'active' }, work),
            memberSites: accountId => asMainAccount(() => accounts(async () => (await TenantMember.find({ where: { userId: accountId }, take: 500 })).map(member => member.tenantId))),
            host: (site, siteDb) => {
              const project = typeof projectOptions === 'function' ? projectOptions(env as Record<string, unknown>, site) : projectOptions;
              const transport = project.mail ?? (mail ? { send: (message: Parameters<NonNullable<typeof mail>['send']>[0]) => mail.send(message) } : undefined);
              const siteMail = localAddress(env.APP_URL) ? devMailTransport(site.id, transport) : transport;
              const made = (host: CmsHost) => siteMail && !transport ? markMailKeptOnly(host) : host;
              return made(createCMS({
                db: siteDb, network: db, site: site.id, modules, resources, plugins,
                people: ormPeople,
                localWebhooks: localAddress(env.APP_URL),
                ...(webhookFetch && !localAddress(env.APP_URL) ? { webhookFetch } : {}),
                ...(storage ? { storage: site.id === MAIN_SITE ? storage : prefixedStorage(storage, `sites/${site.id}/`) } : {}),
                ...(images ? { images } : {}), siteUrl: () => siteUrl(env, site),
                ...(siteMail ? { mailFrom: env.MAIL_FROM || 'no-reply@example.com' } : {}),
                announceNote: announceNoteEvent,
                purgers: [...purgers(env, site), ...(project.purgers ?? [])],
                ...(ai ? { ai } : {}),
                ...(payments ? { payments } : {}),
                secrets: name => { const value = (env as Record<string, unknown>)[name]; return typeof value === 'string' ? value : undefined; },
                env: env as Record<string, unknown>,
                runner: pluginRunner,
                ...(({ purgers: _purgers, reservedPaths: _reserved, updates: _updates, mail: _mail, ...rest }) => rest)(project),
                ...(siteMail ? { mail: siteMail } : {}),
                reservedPaths: [...new Set([...DEFAULT_RESERVED_PATHS, ...reservedRouteSegments(pageFiles), ...(project.reservedPaths ?? [])])],
              }));
            },
        });
        current = { key, network };
        networkUpdates.set(network, updateSettings(env));
    }
    return current.network;
}

function purgers(env: CmsBindings, site: NetworkSite): CachePurger[] {
    const pages = pagesPurger();
    const found = pages ? [pages] : [];
    const token = env.CLOUDFLARE_API_TOKEN?.trim();
    if (!token) return found;
    return [...found, cloudflarePurger({
        token, ...(env.CLOUDFLARE_ZONE_ID ? { zoneId: env.CLOUDFLARE_ZONE_ID } : {}), ...(env.CLOUDFLARE_API_URL ? { api: env.CLOUDFLARE_API_URL } : {}),
        hosts: () => { const host = urlOf(siteUrl(env, site))?.hostname; return host ? [host] : []; },
    })];
}

export function cmsFor(env: CmsBindings): CmsHost {
    return networkFor(env).main;
}

/** Does not use the Host header. Clients control it. */
export function siteUrl(env: CmsBindings, site: Pick<NetworkSite, 'host'>): string | undefined {
    if (!site.host) return env.APP_URL;
    const network = urlOf(env.APP_URL);
    return network?.protocol === 'http:' ? `http://${site.host}${network.port ? `:${network.port}` : ''}` : `https://${site.host}`;
}

function urlOf(value: string | undefined): URL | undefined {
    try { return value ? new URL(value) : undefined; }
    catch { return undefined; }
}

export function currentCms(): CmsHost {
    const c = getRequestContext();
    const cms = c?.get('cms');
    if (!cms) throw new Error('No CMS on this request. Register cmsMiddleware in src/bootstrap/middlewares.ts.');
    return cms;
}

export function localAddress(appUrl: string | undefined): boolean {
    const host = urlOf(appUrl)?.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host?.endsWith('.localhost') === true;
}

export async function siteDatabase(env: CmsBindings, id: string) {
    return networkFor(env).databaseOf(id);
}
